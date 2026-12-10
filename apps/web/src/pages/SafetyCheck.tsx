import { SafetyPanel } from "../components/SafetyPanel";
import { AlertFeed } from "../components/AlertFeed";
import { PageHeader } from "../components/ui";

export default function SafetyCheck() {
  return (
    <>
      <PageHeader title="Safety check: today's opening and food safety" sub="Check these before you take orders. Unsafe temperatures and failed critical checks stop food sales on the server." />
      <AlertFeed />
      <SafetyPanel />
    </>
  );
}
