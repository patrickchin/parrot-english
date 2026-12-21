-- Initial Cloudflare accounts schema from the accounts service migrations.

CREATE TABLE "user" ("id" text not null primary key, "name" text not null, "email" text not null unique, "emailVerified" integer not null, "image" text, "createdAt" date not null, "updatedAt" date not null, "phoneNumber" text unique, "phoneNumberVerified" integer);

CREATE TABLE "session" ("id" text not null primary key, "expiresAt" date not null, "token" text not null unique, "createdAt" date not null, "updatedAt" date not null, "ipAddress" text, "userAgent" text, "userId" text not null references "user" ("id") on delete cascade);

CREATE TABLE "account" ("id" text not null primary key, "accountId" text not null, "providerId" text not null, "userId" text not null references "user" ("id") on delete cascade, "accessToken" text, "refreshToken" text, "idToken" text, "accessTokenExpiresAt" date, "refreshTokenExpiresAt" date, "scope" text, "password" text, "createdAt" date not null, "updatedAt" date not null);

CREATE TABLE "verification" ("id" text not null primary key, "identifier" text not null, "value" text not null, "expiresAt" date not null, "createdAt" date not null, "updatedAt" date not null);

CREATE TABLE "rateLimit" ("id" text not null primary key, "key" text not null unique, "count" integer not null, "lastRequest" bigint not null);

CREATE INDEX "session_userId_idx" on "session" ("userId");

CREATE INDEX "account_userId_idx" on "account" ("userId");

CREATE INDEX "verification_identifier_idx" on "verification" ("identifier");

CREATE TABLE "practice_progress" ("userId" varchar(36) not null references "user" ("id") on delete cascade, "sceneId" varchar(96) not null, "roleId" varchar(96) not null, "lineId" varchar(96) not null, "completed" integer not null, "updatedAt" bigint not null, constraint "practice_progress_pk" primary key ("userId", "sceneId"));

CREATE TABLE "learner_profile" ("userId" varchar(36) primary key references "user" ("id") on delete cascade, "nickname" varchar(80));

CREATE TABLE "saved_scene" ("userId" varchar(36) not null references "user" ("id") on delete cascade, "sceneId" varchar(96) not null, "savedAt" bigint not null, constraint "saved_scene_pk" primary key ("userId", "sceneId"));

CREATE TABLE "phone_challenge" ("key" varchar(64) primary key, "id" varchar(32) not null, "state" varchar(12) not null, "remaining" integer not null, "sendAfter" bigint not null, "expiresAt" bigint not null);

CREATE TABLE "phone_send_budget" ("key" varchar(104) primary key, "used" integer not null, "expiresAt" bigint not null);
