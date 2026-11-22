/** Stand-in body for panels that follow-up agents will implement. */
export function PlaceholderPanel({ title }: { title: string }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-1 p-4 text-center">
      <div className="text-sm font-medium">{title}</div>
      <div className="text-xs text-muted-foreground">coming soon</div>
    </div>
  );
}
