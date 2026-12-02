import { serve } from "inngest/next";
import { inngest, autoConfirmTimer, autoReleaseTimer, emailJobs } from "@/modules/notifications/jobs";

export const { GET, POST, PUT } = serve({
  client: inngest,
  functions: [autoConfirmTimer, autoReleaseTimer, ...emailJobs],
});
