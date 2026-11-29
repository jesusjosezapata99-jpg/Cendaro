import { describe, expect, it } from "vitest";

import {
  isFounderSuperAdmin,
  parseSuperAdminEmails,
} from "../modules/platform-admin";
import {
  createSignedWorkspaceInviteToken,
  verifySignedWorkspaceInviteToken,
} from "../services/invite-token";

const MASTER_SECRET = "test-master-secret-at-least-32-bytes-long-for-hkdf";
const WS_ID = "11111111-2222-4333-8444-555555555555";
const INVITER_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

describe("Founder Super-Admin allowlist (SUPER_ADMIN_EMAILS)", () => {
  it("fails closed when SUPER_ADMIN_EMAILS is unset or blank", () => {
    expect(isFounderSuperAdmin("founder@cendaro.com", undefined)).toBe(false);
    expect(isFounderSuperAdmin("founder@cendaro.com", "")).toBe(false);
    expect(isFounderSuperAdmin("founder@cendaro.com", "   , ;  ")).toBe(false);
    expect(isFounderSuperAdmin(null, "founder@cendaro.com")).toBe(false);
  });

  it("matches comma/semicolon/whitespace separated emails case-insensitively", () => {
    const raw = "  Founder@Cendaro.com, ops@cendaro.com ; ventas@cendaro.ve ";
    const parsed = parseSuperAdminEmails(raw);
    expect([...parsed]).toEqual([
      "founder@cendaro.com",
      "ops@cendaro.com",
      "ventas@cendaro.ve",
    ]);

    expect(isFounderSuperAdmin("FOUNDER@cendaro.com", raw)).toBe(true);
    expect(isFounderSuperAdmin("ventas@cendaro.ve", raw)).toBe(true);
    expect(isFounderSuperAdmin("intruder@evil.com", raw)).toBe(false);
  });
});

describe("Cryptographically signed workspace invite tokens", () => {
  it("creates and verifies a valid 7-day HMAC-SHA256 invite token", () => {
    const nowSec = 1_795_000_000;
    const created = createSignedWorkspaceInviteToken(
      {
        workspaceId: WS_ID,
        workspaceName: "Inversiones El Faro C.A.",
        email: "Vendedor@ElFaro.com",
        role: "vendor",
        inviterId: INVITER_ID,
        nowSeconds: nowSec,
      },
      MASTER_SECRET,
    );

    expect(created.token.startsWith("cwi1.")).toBe(true);
    expect(created.claims.email).toBe("vendedor@elfaro.com");

    const verified = verifySignedWorkspaceInviteToken(
      created.token,
      MASTER_SECRET,
      nowSec + 3600,
    );
    expect(verified.ok).toBe(true);
    if (verified.ok) {
      expect(verified.claims.wsId).toBe(WS_ID);
      expect(verified.claims.wsName).toBe("Inversiones El Faro C.A.");
      expect(verified.claims.role).toBe("vendor");
      expect(verified.claims.email).toBe("vendedor@elfaro.com");
      expect(verified.claims.inviterId).toBe(INVITER_ID);
    }
  });

  it("rejects tampered payload or wrong signing secret", () => {
    const nowSec = 1_795_000_000;
    const created = createSignedWorkspaceInviteToken(
      {
        workspaceId: WS_ID,
        workspaceName: "Distribuidora Los Andes",
        email: "empleado@losandes.ve",
        role: "employee",
        inviterId: INVITER_ID,
        nowSeconds: nowSec,
      },
      MASTER_SECRET,
    );

    // Attempt privilege escalation by swapping payload role to "admin"
    const [, , sigPart] = created.token.split(".");
    const forgedPayload = Buffer.from(
      JSON.stringify({ ...created.claims, role: "admin" }),
      "utf8",
    ).toString("base64url");
    const forgedToken = `cwi1.${forgedPayload}.${sigPart}`;

    expect(
      verifySignedWorkspaceInviteToken(forgedToken, MASTER_SECRET, nowSec),
    ).toEqual({
      ok: false,
      reason: "bad_signature",
    });

    expect(
      verifySignedWorkspaceInviteToken(
        created.token,
        "another-different-secret-32-chars-minimum",
        nowSec,
      ),
    ).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("rejects expired and malformed tokens", () => {
    const nowSec = 1_795_000_000;
    const created = createSignedWorkspaceInviteToken(
      {
        workspaceId: WS_ID,
        workspaceName: "Comercial Caracas",
        email: "caja@caracas.ve",
        role: "employee",
        inviterId: INVITER_ID,
        ttlSeconds: 600,
        nowSeconds: nowSec,
      },
      MASTER_SECRET,
    );

    expect(
      verifySignedWorkspaceInviteToken(
        created.token,
        MASTER_SECRET,
        nowSec + 601,
      ),
    ).toEqual({
      ok: false,
      reason: "expired",
    });

    expect(
      verifySignedWorkspaceInviteToken("garbage-token", MASTER_SECRET, nowSec),
    ).toEqual({
      ok: false,
      reason: "malformed",
    });
  });
});
