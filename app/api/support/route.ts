import { teamMode, teamRevoked } from "../../../lib/server/persistence";
import {
  teamCatalog,
  teamOperation,
  teamSession,
} from "../../../lib/server/team";
import { NextRequest, NextResponse } from "next/server";
import type { RecoveryAdminState } from "../../../lib/types";
import {
  administrativeOperation,
  loginState,
  logout,
} from "../../../lib/server/admin";
import { reply } from "../../../lib/engine";
import { recoverySnapshot, isQuotaError } from "../../../lib/server/recovery";
import { sopAgentTurn } from "../../../lib/server/sop-agent";
import { packKey, recoveryPacks } from "../../../lib/server/flow-library";
import { catalogView, serving } from "../../../lib/server/serving";
import {
  catalog,
  customerTurn,
  getGuide,
  guideFrom,
} from "../../../lib/server/customer";
import {
  digest,
  verifyTeamPassword,
  newSession,
  rate,
  readBody,
  session,
  setSession,
  SupportError,
  validateRequest,
  verifyPassword,
} from "../../../lib/server/security";
import { body, parse, schema } from "../../../lib/server/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function json(value: unknown, status = 200) {
  return NextResponse.json(value, {
    status,
    headers: {
      "Cache-Control": "private, no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow",
      "Referrer-Policy": "no-referrer",
    },
  });
}

export async function POST(req: NextRequest) {
  try {
    validateRequest(req);
    const { op, data } = parse(body, await readBody(req, 4_000_000));
    // Probe the primary on every request. Once it accepts connections, even
    // a warm instance immediately uses the authoritative release again.
    const snapshot = await rate(req, "requests", 300, 60).catch(
      async (error) => {
        const backup = !teamMode && recoverySnapshot(error);
        if (!backup) throw error;
        await rate(req, "requests", 300, 60, undefined, true);
        return backup;
      },
    );
    if (teamMode) {
      if (op === "teamLogin") {
        await rate(req, "team-login", 25, 300);
        verifyTeamPassword(parse(schema.login, data).password);
        const response = json(await teamCatalog());
        setSession(req, response, "team", newSession());
        return response;
      }
      if (op === "teamLogout") {
        const user = session(req, "team");
        if (user)
          await teamRevoked(
            digest("team:" + user.id),
            user.born + 8 * 3600_000,
          );
        const response = json({ ok: true });
        setSession(req, response, "team");
        return response;
      }
      const user = await teamSession(req);
      if (!user)
        return json({ error: "Team sign-in required.", team: true }, 401);
      return json(await teamOperation(req, op, data, user.id));
    }
    if (op === "logout") {
      const admin = session(req, "admin");
      if (!snapshot && admin) await logout(admin.id);
      const response = json({ ok: true });
      setSession(req, response, "admin");
      setSession(req, response, "recovery");
      return response;
    }
    // Never consult the private workspace, mint a normal admin session or
    // trust one whose revocation cannot be checked while Neon is suspended.
    if (snapshot && (op === "login" || op === "admin")) {
      if (op === "login") {
        await rate(req, "recovery-login", 5, 300, undefined, true);
        await rate(req, "recovery-total", 40, 300, "all", true);
        verifyPassword(parse(schema.login, data).password);
      } else if (!session(req, "recovery")) {
        return json(
          { error: "Sign in for read-only access.", readOnly: true },
          401,
        );
      }
      const { products, guides, capturedAt, expiresAt } = snapshot;
      const procedures = recoveryPacks(snapshot).flatMap((pack) =>
        pack.flows.flatMap(({ id, title, guideId, guideIds }) =>
          guideId
            ? [{ id, title, guideId, guideIds: guideIds ?? [guideId] }]
            : [],
        ),
      );
      const response = json({
        readOnly: true,
        products,
        guides,
        procedures,
        capturedAt,
        expiresAt,
      } satisfies RecoveryAdminState);
      if (op === "login") {
        setSession(req, response, "recovery", newSession());
        setSession(req, response, "admin");
      }
      return response;
    }
    if (
      snapshot &&
      op !== "catalog" &&
      op !== "guide" &&
      op !== "turn" &&
      op !== "agentTurn"
    )
      throw new SupportError(
        "Read-only mode is active. Changes and private data require the live database.",
        503,
      );
    if (op === "login") {
      await rate(req, "login", 10, 300);
      verifyPassword(parse(schema.login, data).password);
      const response = json(await loginState());
      setSession(req, response, "admin", newSession());
      if (req.cookies.has("unitree_recovery"))
        setSession(req, response, "recovery");
      return response;
    }
    if (
      op === "catalog" ||
      op === "turn" ||
      op === "agentTurn" ||
      op === "guide"
    ) {
      const visitor = session(req, "visitor") || newSession();
      let response: NextResponse;
      if (op === "turn") {
        await rate(req, "turns", 100, 60, undefined, !!snapshot);
        await rate(req, "chat", 35, 60, visitor.id, !!snapshot);
        const input = parse(schema.turn, data);
        if (snapshot && input.image)
          throw new SupportError(
            "Online image analysis is paused. Refresh to use on-device text recognition.",
            503,
          );
        if (input.image) await rate(req, "images", 12, 60);
        response = json(
          snapshot
            ? reply(input, snapshot.products, snapshot.guides)
            : await customerTurn(input, visitor.id),
        );
      } else if (op === "agentTurn") {
        await rate(req, "route-turns", 100, 60, undefined, !!snapshot);
        await rate(req, "route-chat", 35, 60, visitor.id, !!snapshot);
        const input = parse(schema.agentTurn, data);
        if (snapshot) {
          response = json(
            await sopAgentTurn(input, req.signal, {
              ...snapshot,
              packs: recoveryPacks(snapshot),
            }),
          );
        } else {
          const first = await serving("search");
          const decision = await sopAgentTurn(input, req.signal, {
            ...first.value,
            settings: first.settings,
          });
          if (decision.mode === "llm" || first.settings?.chat.enabled) {
            // Staff may have revoked the selected flow during provider I/O.
            const current = await serving("search");
            response = json(
              !first.revision || current.revision !== first.revision
                ? await sopAgentTurn(input, req.signal, current.value)
                : decision,
            );
          } else response = json(decision);
        }
      } else if (op === "guide") {
        const { id, product } = parse(schema.guide, data);
        response = json(
          snapshot
            ? guideFrom(snapshot, id, product)
            : await getGuide(id, product),
        );
      } else
        response = json(
          snapshot
            ? {
                ...catalogView(snapshot, snapshot.contacts),
                readOnly: true,
                flowPacks: recoveryPacks(snapshot).map(packKey),
              }
            : await catalog(),
        );
      setSession(req, response, "visitor", visitor);
      return response;
    }

    const admin = session(req, "admin");
    if (!admin && op === "admin" && session(req, "recovery")) {
      const response = json(
        {
          error:
            "The database is back online. Sign in again to manage the workspace.",
        },
        401,
      );
      setSession(req, response, "recovery");
      return response;
    }
    if (!admin)
      throw new SupportError("Please sign in to manage the workspace.", 401);
    if (op === "testModel" || op === "testTurn")
      await rate(req, "admin-ai", 30, 60, admin.id);
    return json(await administrativeOperation(op, data, admin.id));
  } catch (error) {
    if (error instanceof SupportError) {
      const response = json({ error: error.message }, error.code);
      if (error.retry) response.headers.set("Retry-After", String(error.retry));
      return response;
    }
    // Never expose upstream errors, SQL, model credentials or input in logs.
    console.error(
      "[support]",
      isQuotaError(error)
        ? "Database quota exceeded"
        : error instanceof Error
          ? error.name
          : "Backend error",
    );
    return json(
      {
        error:
          "The support service is temporarily unavailable. Please try again.",
      },
      503,
    );
  }
}
