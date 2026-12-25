import { and, eq, gt } from "drizzle-orm";
import { getDb } from "../../db";
import {
  identities,
  inventory,
  playerProgress,
  profiles,
  rewardLedger,
  sessions,
  users,
  wallets,
} from "../../db/schema";
import {
  createPublicCode,
  createSessionToken,
  hashSessionToken,
  sessionExpiresAt,
} from "./session";
import { STARTER_SELECTED_KINDS } from "../game/cards";
import { STARTER_COINS } from "../game/player-progress";

export type AccountSnapshot = {
  id: string;
  status: "active" | "banned" | "deleted";
  profile: {
    publicCode: string;
    nickname: string;
    avatarId: string | null;
    frameId: string | null;
    titleId: string | null;
  };
  wallet: {
    coins: number;
    cosmeticCurrency: number;
  };
};

export type CreatedGuestAccount = {
  account: AccountSnapshot;
  sessionToken: string;
  expiresAt: Date;
};

export type CreatedAccountSession = {
  sessionToken: string;
  expiresAt: Date;
};

function toSnapshot(row: {
  id: string;
  status: "active" | "banned" | "deleted";
  publicCode: string;
  nickname: string;
  avatarId: string | null;
  frameId: string | null;
  titleId: string | null;
  coins: number;
  cosmeticCurrency: number;
}): AccountSnapshot {
  return {
    id: row.id,
    status: row.status,
    profile: {
      publicCode: row.publicCode,
      nickname: row.nickname,
      avatarId: row.avatarId,
      frameId: row.frameId,
      titleId: row.titleId,
    },
    wallet: {
      coins: row.coins,
      cosmeticCurrency: row.cosmeticCurrency,
    },
  };
}

export async function findAccountBySessionToken(
  sessionToken: string,
  now = new Date(),
): Promise<AccountSnapshot | null> {
  const db = getDb();
  const tokenHash = await hashSessionToken(sessionToken);
  const row = await db
    .select({
      id: users.id,
      status: users.status,
      publicCode: profiles.publicCode,
      nickname: profiles.nickname,
      avatarId: profiles.avatarId,
      frameId: profiles.frameId,
      titleId: profiles.titleId,
      coins: wallets.coins,
      cosmeticCurrency: wallets.cosmeticCurrency,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .innerJoin(profiles, eq(profiles.userId, users.id))
    .innerJoin(wallets, eq(wallets.userId, users.id))
    .where(
      and(
        eq(sessions.tokenHash, tokenHash),
        gt(sessions.expiresAt, now),
      ),
    )
    .get();
  return row ? toSnapshot(row) : null;
}

export async function findAccountByUserId(
  userId: string,
): Promise<AccountSnapshot | null> {
  const db = getDb();
  const row = await db
    .select({
      id: users.id,
      status: users.status,
      publicCode: profiles.publicCode,
      nickname: profiles.nickname,
      avatarId: profiles.avatarId,
      frameId: profiles.frameId,
      titleId: profiles.titleId,
      coins: wallets.coins,
      cosmeticCurrency: wallets.cosmeticCurrency,
    })
    .from(users)
    .innerJoin(profiles, eq(profiles.userId, users.id))
    .innerJoin(wallets, eq(wallets.userId, users.id))
    .where(eq(users.id, userId))
    .get();
  return row ? toSnapshot(row) : null;
}

export async function getGoogleIdentity(
  userId: string,
): Promise<{ email: string | null } | null> {
  const row = await getDb()
    .select({ email: identities.providerEmail })
    .from(identities)
    .where(and(eq(identities.userId, userId), eq(identities.provider, "google")))
    .get();
  return row ?? null;
}

export async function findGoogleIdentity(
  providerUserId: string,
): Promise<{ id: string; userId: string } | null> {
  return await getDb()
    .select({ id: identities.id, userId: identities.userId })
    .from(identities)
    .where(and(
      eq(identities.provider, "google"),
      eq(identities.providerUserId, providerUserId),
    ))
    .get() ?? null;
}

export async function createAccountSession(
  userId: string,
  now = new Date(),
): Promise<CreatedAccountSession> {
  const sessionToken = createSessionToken();
  const expiresAt = sessionExpiresAt(now);
  await getDb().insert(sessions).values({
    tokenHash: await hashSessionToken(sessionToken),
    userId,
    expiresAt,
    createdAt: now,
  });
  return { sessionToken, expiresAt };
}

export async function signInKnownGoogleIdentity(currentUserId: string, subject: string, email: string | null) {
  const match = await findGoogleIdentity(subject);
  if (!match || (await findAccountByUserId(match.userId))?.status !== "active") return null;
  await getDb().update(identities).set({ providerEmail: email }).where(eq(identities.id, match.id));
  const session = await createAccountSession(match.userId);
  return { ...session, userId: match.userId, switched: match.userId !== currentUserId };
}

export async function connectGoogleIdentity(
  currentUserId: string,
  providerUserId: string,
  providerEmail: string | null,
  now = new Date(),
): Promise<CreatedAccountSession & { userId: string; switched: boolean }> {
  const db = getDb();
  let identity = await findGoogleIdentity(providerUserId);
  if (!identity && await getGoogleIdentity(currentUserId)) {
    const linked = await createGuestAccount(now, { subject: providerUserId, email: providerEmail });
    return { sessionToken: linked.sessionToken, expiresAt: linked.expiresAt, userId: linked.account.id, switched: true };
  }
  if (!identity) {
    try {
      const identityId = crypto.randomUUID();
      await db.insert(identities).values({
        id: identityId,
        userId: currentUserId,
        provider: "google",
        providerUserId,
        providerEmail,
        createdAt: now,
      });
      identity = { id: identityId, userId: currentUserId };
    } catch {
      identity = await findGoogleIdentity(providerUserId);
      if (!identity) throw new Error("google-identity-link-failed");
    }
  }
  if (providerEmail) {
    await db.update(identities)
      .set({ providerEmail })
      .where(eq(identities.id, identity.id));
  }
  const session = await createAccountSession(identity.userId, now);
  return {
    ...session,
    userId: identity.userId,
    switched: identity.userId !== currentUserId,
  };
}

export async function createGuestAccount(
  now = new Date(),
  link?: { subject: string; email: string | null },
): Promise<CreatedGuestAccount> {
  const db = getDb();
  const userId = crypto.randomUUID();
  const identityId = crypto.randomUUID();
  const sessionToken = createSessionToken();
  const tokenHash = await hashSessionToken(sessionToken);
  const expiresAt = sessionExpiresAt(now);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const publicCode = createPublicCode();
    const nickname = `Игрок ${publicCode.slice(-4)}`;
    try {
      await db.batch([
        db.insert(users).values({
          id: userId,
          status: "active",
          createdAt: now,
          updatedAt: now,
        }),
        db.insert(identities).values({
          id: identityId,
          userId,
          provider: "guest",
          providerUserId: userId,
          createdAt: now,
        }),
        ...(link ? [db.insert(identities).values({
          id: crypto.randomUUID(),
          userId,
          provider: "google",
          providerUserId: link.subject,
          providerEmail: link.email,
          createdAt: now,
        })] : []),
        db.insert(profiles).values({
          userId,
          publicCode,
          nickname,
          createdAt: now,
          updatedAt: now,
        }),
        db.insert(wallets).values({
          userId,
          coins: STARTER_COINS,
          cosmeticCurrency: 0,
          updatedAt: now,
        }),
        db.insert(rewardLedger).values({
          id: crypto.randomUUID(), operationId: `starter-${userId}`, userId,
          currency: "coins", amount: STARTER_COINS, balanceAfter: STARTER_COINS,
          reason: "starter-grant", createdAt: now,
        }),
        db.insert(playerProgress).values({
          userId,
          selectedKinds: JSON.stringify(STARTER_SELECTED_KINDS),
          createdAt: now,
          updatedAt: now,
        }),
        ...STARTER_SELECTED_KINDS.map((itemId) => db.insert(inventory).values({
          userId,
          itemId,
          quantity: 1,
          acquiredAt: now,
        })),
        db.insert(sessions).values({
          tokenHash,
          userId,
          expiresAt,
          createdAt: now,
        }),
      ]);

      return {
        account: {
          id: userId,
          status: "active",
          profile: {
            publicCode,
            nickname,
            avatarId: null,
            frameId: null,
            titleId: null,
          },
          wallet: { coins: STARTER_COINS, cosmeticCurrency: 0 },
        },
        sessionToken,
        expiresAt,
      };
    } catch (error) {
      if (attempt === 2) throw error;
    }
  }

  throw new Error("Guest account could not be created");
}

export async function revokeSession(sessionToken: string): Promise<void> {
  const db = getDb();
  const tokenHash = await hashSessionToken(sessionToken);
  await db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
}
