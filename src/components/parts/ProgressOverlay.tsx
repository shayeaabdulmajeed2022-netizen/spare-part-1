interface ProgressOverlayProps {
  label?: string;
  current: number;
  total: number;
}

export function ProgressOverlay({ label = "جاري الاستيراد...", current, total }: ProgressOverlayProps) {
  const pct = total > 0 ? Math.min(100, Math.round((current / total) * 100)) : 0;
  return (
    <div className="fixed inset-0 z-[100] bg-black/60 backdrop-blur-sm flex items-center justify-center px-4">
      <div className="bg-card border border-border rounded-2xl shadow-2xl w-full max-w-md p-6">
        <div className="flex items-center justify-between mb-3">
          <span className="font-bold text-base">{label}</span>
          <span className="font-mono text-lg font-bold text-primary">{pct}%</span>
        </div>
        <div className="h-3 w-full bg-muted rounded-full overflow-hidden">
          <div
            className="h-full bg-gradient-to-r from-primary to-primary/70 transition-all duration-200"
            style={{ width: `${pct}%` }}
          />
        </div>
        <div className="mt-2 text-xs text-muted-foreground text-center">
          {current} / {total}
        </div>
      </div>
    </div>
  );
}
