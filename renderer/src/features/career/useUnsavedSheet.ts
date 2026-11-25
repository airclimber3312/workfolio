import { useEffect } from "react";
export const leaveSheetEditor = () =>
  window.dispatchEvent(new Event("native-sheet-leave", { cancelable: true }));
export function useUnsavedSheet(dirty: boolean, message = "Discard unsaved Google Sheet edits?") {
  useEffect(() => {
    const leave = (event: Event) => {
      if (dirty && !window.confirm(message))
        event.preventDefault();
    };
    const close = (event: BeforeUnloadEvent) => {
      if (dirty) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("native-sheet-leave", leave);
    window.addEventListener("beforeunload", close);
    return () => {
      window.removeEventListener("native-sheet-leave", leave);
      window.removeEventListener("beforeunload", close);
    };
  }, [dirty, message]);
}
