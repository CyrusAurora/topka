import { useEffect, type ReactElement } from "react";
import { bootstrap } from "./lib/session";
import "./app.scss";

export default function App({ children }: { children: ReactElement }) {
  useEffect(() => {
    void bootstrap();
  }, []);
  return <>{children}</>;
}
