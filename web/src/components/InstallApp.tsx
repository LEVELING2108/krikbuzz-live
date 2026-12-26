import { useState } from "react";
import { installsFromShareMenu, useInstall } from "../install";

/** Installs the app on the home screen, or says how on an iPhone. Nothing where it can't be, or already is. */
export function InstallApp() {
  const install = useInstall();
  const [tip, setTip] = useState(false);
  if (!install && !installsFromShareMenu()) return null;

  return (
    <div className="install">
      <button type="button" className="button-secondary" onClick={install ?? (() => setTip(true))}>Install app</button>
      <p className="install-note" role="status">
        {tip ? "Tap Share, then Add to Home Screen." : "Opens like an app, and keeps the last score offline."}
      </p>
    </div>
  );
}
