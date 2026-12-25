import { useEffect, useState } from "react";

export function useTime(offset: number) {
  const [now, update] = useState(Date.now);
  useEffect(() => {
    const id = window.setInterval(() => update(Date.now()), 500);
    return () => window.clearInterval(id);
  }, []);
  return now + offset;
}
