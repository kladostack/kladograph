import { seed } from "./seed";

// Every run starts from the same 59 fake accounts, with security rules off as
// in a default install. security-rules.spec.ts turns them on for itself.
export default function globalSetup(): void {
  seed();
}
