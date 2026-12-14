"use strict";
const { onRequest } = require("firebase-functions/v2/https");
const { defineSecret, defineString } = require("firebase-functions/params");
const { makeApp } = require("./app.js");
const { createServer } = require("./server.js");
const { makeGitHub } = require("./github.js");
const { makeCapture } = require("./capture.js");
// Written by capture/scripts/extract-model.js before every deploy.
const model = require("./model.generated.js");

const CAPTURE_KEY = defineSecret("CAPTURE_KEY");
const VAULT_TOKEN = defineSecret("VAULT_TOKEN");
// Not secret. They live in capture/functions/.env.
const VAULT_REPO = defineString("VAULT_REPO");
const VAULT_BRANCH = defineString("VAULT_BRANCH");

const app = makeApp({
  // A stored secret can carry a trailing newline from how it was set.
  getKey: () => CAPTURE_KEY.value().trim(),
  createServer: () => createServer(makeCapture({
    model,
    gh: makeGitHub({
      fetch,
      token: VAULT_TOKEN.value().trim(),
      repo: VAULT_REPO.value().trim(),
      branch: VAULT_BRANCH.value().trim(),
    }),
  })),
});

exports.capture = onRequest(
  {
    region: "us-central1",
    secrets: [CAPTURE_KEY, VAULT_TOKEN],
    maxInstances: 2,
    timeoutSeconds: 30,
    memory: "256MiB",
    invoker: "public",
  },
  app
);
