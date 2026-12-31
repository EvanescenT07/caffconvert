export default function Loading() {
  return (
    <div
      aria-busy="true"
      className="mx-auto max-w-[1040px] space-y-6 px-4 py-14 sm:px-6"
    >
      <div className="mx-auto h-10 w-3/4 max-w-md animate-pulse rounded bg-[color:var(--surface-subtle)] motion-reduce:animate-none" />
      <div className="mx-auto h-5 w-2/3 max-w-lg animate-pulse rounded bg-[color:var(--surface-subtle)] motion-reduce:animate-none" />
      <div className="mx-auto h-64 w-full max-w-[780px] animate-pulse rounded-[20px] border border-[color:var(--border-subtle)] bg-[color:var(--surface-solid)] motion-reduce:animate-none" />
    </div>
  );
}
