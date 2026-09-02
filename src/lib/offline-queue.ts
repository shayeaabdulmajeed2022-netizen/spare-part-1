import { supabase } from "@/integrations/supabase/client";
import { useEffect, useState } from "react";

/**
 * Offline Queue — قائمة العمليات المؤجلة.
 * تُخزَّن العمليات محلياً عند انقطاع الاتصال وتُنفَّذ تلقائياً عند العودة.
 * كل عملية لها transaction_id فريد لمنع التكرار عند إعادة المزامنة.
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
};

const QUEUE_KEY = "offline-queue:v1";
const DONE_KEY = "offline-queue:done:v1";
const MAX_TRIES = 5;
const MAX_DONE = 500;

function newId(): string {
  try {
    if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  } catch {}
  return `tx-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function read<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key);
    const v = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? (v as T[]) : [];
  } catch {
    return [];
  }
}

function write(key: string, rows: unknown[]) {
  try {
    localStorage.setItem(key, JSON.stringify(rows));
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

const listeners = new Set<(n: number) => void>();

function emit() {
  const n = getQueue().length;
  listeners.forEach((fn) => fn(n));
}

function setQueue(rows: QueuedOp[]) {
  write(QUEUE_KEY, rows);
  emit();
}

/** أضف عملية للقائمة المؤجلة. */
export function enqueue(op: Omit<QueuedOp, "transaction_id" | "createdAt" | "tries">): string {
  const entry: QueuedOp = { ...op, transaction_id: newId(), createdAt: Date.now(), tries: 0 };
  setQueue([...getQueue(), entry]);
  return entry.transaction_id;
}

async function apply(entry: QueuedOp): Promise<void> {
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

let flushing = false;

/** نفّذ كل العمليات المؤجلة. يتخطى أي عملية سبق تنفيذها (نفس transaction_id). */
export async function flushQueue(): Promise<{ done: number; failed: number }> {
  if (flushing || typeof navigator === "undefined" || !navigator.onLine) return { done: 0, failed: 0 };
  flushing = true;
  let done = 0;
  let failed = 0;
  try {
    const pending = getQueue();
    const remaining: QueuedOp[] = [];
    for (const entry of pending) {
      if (isDone(entry.transaction_id)) continue; // منع التكرار
      try {
        await apply(entry);
        markDone(entry.transaction_id);
        done++;
      } catch {
        const tries = entry.tries + 1;
        if (tries < MAX_TRIES) remaining.push({ ...entry, tries });
        else failed++;
      }
    }
    setQueue(remaining);
  } finally {
    flushing = false;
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
  const entry: QueuedOp = { ...op, transaction_id: newId(), createdAt: Date.now(), tries: 0 };
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    setQueue([...getQueue(), entry]);
    return false;
  }
  try {
    await apply(entry);
    markDone(entry.transaction_id);
    return true;
  } catch (err) {
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setQueue([...getQueue(), entry]);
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
  const run = () => void flushQueue();
  window.addEventListener("online", run);
  window.setInterval(run, 30000);
  run();
}

/** عدد العمليات المؤجلة (للواجهة). */
export function useQueueCount(): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    setCount(getQueue().length);
    const fn = (n: number) => setCount(n);
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }, []);
  return count;
}
