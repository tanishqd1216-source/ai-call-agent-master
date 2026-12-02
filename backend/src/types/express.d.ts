import type { Company, User } from "../../generated/prisma/client.js";

declare global {
  namespace Express {
    interface Request {
      // Set by requireAuth: a logged-in dashboard user.
      auth?: {
        // For a platform admin who has opened another company, `user.role` is
        // "admin" and `user.companyId` is that company's, so every route that
        // scopes by company or checks a role treats them as its admin.
        user: User;
        // The company this request acts in.
        company: Company;
        // The company the user actually belongs to.
        homeCompany: Company;
        platformAdmin: boolean;
        // True while a platform admin is acting in a company other than their own.
        actingAsPlatformAdmin: boolean;
        sessionToken: string;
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
