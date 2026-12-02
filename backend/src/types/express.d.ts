import type { Company, User } from "../../generated/prisma/client.js";

declare global {
  namespace Express {
    interface Request {
      // Set by requireAuth: a logged-in dashboard user.
      auth?: {
        user: User;
        company: Company;
      };
      // Set by requireApiKey: the voice agent process acting for one company.
      machine?: {
        apiKeyId: string;
        apiKeyName: string;
        companyId: string;
      };
    }
  }
}

export {};
