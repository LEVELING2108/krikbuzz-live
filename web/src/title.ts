import { useEffect } from "react";

/** Sets the browser tab's title, which screen readers read when a page opens: "Chat · … · Krikbuzz Live". */
export function useTitle(...parts: string[]) {
  const title = [...parts, "Krikbuzz Live"].join(" · ");
  useEffect(() => {
    document.title = title;
  }, [title]);
}
