const bangkokDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Bangkok",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function businessDate(now: Date, cutoff: string) {
  const minutes = Number(cutoff.slice(0, 2)) * 60 + Number(cutoff.slice(3, 5));
  return bangkokDate.format(new Date(now.getTime() - minutes * 60_000));
}
