import { supabase } from "./department-client";
import { departmentCacheKey, getDepartmentScope } from "./department-scope";
import { useEffect, useState } from "react";
import { getLastSync, isOffline, onLastSyncChange, patchTable, touchLastSync } from "@/lib/local-db";

/**
 * Offline Queue — قائمة العمليات المؤجلة.
 * تُخزَّن العمليات محلياً عند انقطاع الاتصال وتُنفَّذ تلقائياً عند العودة.
 * كل عملية لها transaction_id فريد لمنع التكرار عند إعادة المزامنة،
 * ولا تُحذف من القائمة إلا بعد نجاح إرسالها فعلياً للخادم.
 */

export type QueuedOp = {
  transaction_id: string;
  table: string;
  op: "insert" | "update" | "delete";
  values?: Record<string, unknown>;
  match?: Record<string, unknown>;
  label?: string;
  createdAt: number;
  tries: number;
  lastError?: string;
  userId?: string;
  departmentId?: string;
};

const QUEUE_KEY = "offline-queue:v1";
const DONE_KEY = "offline-queue:done:v1";
const MAX_DONE = 1000;
/** حدث يُطلق بعد نجاح مزامنة أي عملية — تستخدمه الصفحات لإعادة تحميل البيانات. */
export const QUEUE_FLUSHED_EVENT = "offline-queue:flushed";

function newId(): string {
  try {
    if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  } catch {}
  return `tx-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function read<T>(key: string): T[] {
  if (!getDepartmentScope()) return [];
  try {
    const raw = localStorage.getItem(departmentCacheKey(key));
    const v = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? (v as T[]) : [];
  } catch {
    return [];
  }
}

function write(key: string, rows: unknown[]) {
  try {
    localStorage.setItem(departmentCacheKey(key), JSON.stringify(rows));
  } catch {}
}

export function getQueue(): QueuedOp[] {
  return read<QueuedOp>(QUEUE_KEY);
}

function getDone(): string[] {
  return read<string>(DONE_KEY);
}

function markDone(id: string) {
  const done = getDone();
  if (done.includes(id)) return;
  done.push(id);
  write(DONE_KEY, done.slice(-MAX_DONE));
}

function isDone(id: string): boolean {
  return getDone().includes(id);
}

type SyncState = { pending: number; syncing: boolean; lastSync: number | null };
const listeners = new Set<(s: SyncState) => void>();
let syncing = false;
export function isQueueSyncing() { return syncing; }
/** Legacy writes are retained, but never replayed under an unverified account. */
export function hasLegacyQueue(): boolean {
  try { return (JSON.parse(localStorage.getItem(QUEUE_KEY) ?? "[]") as unknown[]).length > 0; } catch { return false; }
}
let lastSyncMemo: number | null = null;

function snapshot(): SyncState {
  return { pending: getQueue().length, syncing, lastSync: lastSyncMemo };
}

function emit() {
  const s = snapshot();
  listeners.forEach((fn) => fn(s));
}

function setQueue(rows: QueuedOp[]) {
  write(QUEUE_KEY, rows);
  emit();
}

/** طبّق العملية على النسخة المحلية فوراً حتى تظهر للمستخدم بدون انتظار الاتصال. */
async function applyLocal(entry: QueuedOp) {
  try {
    await patchTable<Record<string, any>>(entry.table, (rows) => {
      const matches = (r: Record<string, any>) =>
        !!entry.match && Object.entries(entry.match).every(([k, v]) => String(r[k]) === String(v));
      if (entry.op === "update") {
        return rows.map((r) => (matches(r) ? { ...r, ...entry.values, updated_at: new Date().toISOString(), _pending: true } : r));
      }
      if (entry.op === "delete") return rows.filter((r) => !matches(r));
      if (entry.op === "insert") {
        const row = { id: -Date.now(), created_at: new Date().toISOString(), ...entry.values, _pending: true };
        return [row, ...rows];
      }
      return rows;
    });
  } catch {}
}

/** أضف عملية للقائمة المؤجلة وطبّقها محلياً. */
export function enqueue(op: Omit<QueuedOp, "transaction_id" | "createdAt" | "tries">): string {
  const scope = getDepartmentScope();
  if (!scope) throw new Error("لم يتم تحديد قسم المستخدم");
  const entry: QueuedOp = { ...op, transaction_id: newId(), createdAt: Date.now(), tries: 0, userId: scope.userId, departmentId: scope.departmentId };
  setQueue([...getQueue(), entry]);
  void applyLocal(entry);
  return entry.transaction_id;
}

async function apply(entry: QueuedOp): Promise<void> {
  const scope = getDepartmentScope();
  if (!scope || entry.userId !== scope.userId || entry.departmentId !== scope.departmentId) throw new Error("العملية مرتبطة بمستخدم أو قسم آخر");
  const q = (supabase as any).from(entry.table);
  let builder: any;
  if (entry.op === "insert") builder = q.insert(entry.values);
  else if (entry.op === "update") builder = q.update(entry.values);
  else builder = q.delete();
  if (entry.op !== "insert" && entry.match) {
    for (const [k, v] of Object.entries(entry.match)) builder = builder.eq(k, v);
  }
  const { error } = await builder;
  if (error) throw new Error(error.message);
}

/**
 * نفّذ كل العمليات المؤجلة بالترتيب.
 * - يتخطى أي عملية سبق تنفيذها (نفس transaction_id).
 * - تُحذف العملية من القائمة فقط بعد نجاحها؛ عند الفشل تبقى محفوظة لمحاولة لاحقة ولا تضيع.
 */
export async function flushQueue(): Promise<{ done: number; failed: number }> {
  if (syncing || isOffline() || !getDepartmentScope()) return { done: 0, failed: 0 };
  const pending = getQueue();
  if (!pending.length) return { done: 0, failed: 0 };
  syncing = true;
  emit();
  let done = 0;
  let failed = 0;
  try {
    for (const entry of pending) {
      if (isDone(entry.transaction_id)) {
        setQueue(getQueue().filter((e) => e.transaction_id !== entry.transaction_id));
        continue;
      }
      try {
        await apply(entry);
        markDone(entry.transaction_id);
        // إزالة العملية فقط بعد نجاح المزامنة
        setQueue(getQueue().filter((e) => e.transaction_id !== entry.transaction_id));
        done++;
      } catch (err: any) {
        failed++;
        setQueue(
          getQueue().map((e) =>
            e.transaction_id === entry.transaction_id
              ? { ...e, tries: e.tries + 1, lastError: String(err?.message ?? err) }
              : e,
          ),
        );
        if (isOffline()) break;
      }
    }
    if (done > 0) {
      await touchLastSync();
      if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(QUEUE_FLUSHED_EVENT, { detail: { done, failed } }));
    }
  } finally {
    syncing = false;
    emit();
  }
  return { done, failed };
}

/**
 * نفّذ العملية مباشرة إن كان هناك اتصال، وإلا أضفها للقائمة المؤجلة.
 * ترجع true إذا نُفّذت الآن، و false إذا تم تأجيلها.
 */
export async function mutateOrQueue(
  op: Omit<QueuedOp, "transaction_id" | "createdAt" | "tries">,
): Promise<boolean> {
  if (isOffline()) {
    enqueue(op);
    return false;
  }
  // إن كانت هناك عمليات معلقة سابقة، أرسلها أولاً للحفاظ على الترتيب
  if (getQueue().length) await flushQueue();
  const scope = getDepartmentScope();
  if (!scope) throw new Error("لم يتم تحديد قسم المستخدم");
  const entry: QueuedOp = { ...op, transaction_id: newId(), createdAt: Date.now(), tries: 0, userId: scope.userId, departmentId: scope.departmentId };
  try {
    await apply(entry);
    markDone(entry.transaction_id);
    await applyLocal(entry);
    return true;
  } catch (err: any) {
    const msg = String(err?.message ?? "");
    if (isOffline() || /fetch|network|Failed to fetch|NetworkError|timeout/i.test(msg)) {
      setQueue([...getQueue(), entry]);
      void applyLocal(entry);
      return false;
    }
    throw err;
  }
}

let started = false;

/** يبدأ المزامنة التلقائية عند عودة الاتصال. */
export function startOfflineQueue() {
  if (started || typeof window === "undefined") return;
  started = true;
  void getLastSync().then((at) => {
    lastSyncMemo = at;
    emit();
  });
  onLastSyncChange((at) => {
    lastSyncMemo = at;
    emit();
  });
  const run = () => void flushQueue();
  window.addEventListener("online", run);
  window.setInterval(run, 30000);
  run();
}

/** عدد العمليات المؤجلة (للواجهة). */
export function useQueueCount(): number {
  return useSyncState().pending;
}

/** حالة المزامنة الكاملة: المعلقة، جارية، آخر مزامنة. */
export function useSyncState(): SyncState {
  const [state, setState] = useState<SyncState>({ pending: 0, syncing: false, lastSync: null });
  useEffect(() => {
    setState(snapshot());
    if (lastSyncMemo === null) void getLastSync().then((at) => { lastSyncMemo = at; setState(snapshot()); });
    listeners.add(setState);
    return () => {
      listeners.delete(setState);
    };
  }, []);
  return state;
}
