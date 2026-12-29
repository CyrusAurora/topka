import { useEffect, type ReactElement } from "react";
import { loadLocaleFromMe } from "./lib/i18n";
import { bootstrap } from "./lib/session";
import "./app.scss";

export default function App({ children }: { children: ReactElement }) {
  useEffect(() => {
    void bootstrap().then(() => loadLocaleFromMe());
  }, []);
  return <>{children}</>;
}
