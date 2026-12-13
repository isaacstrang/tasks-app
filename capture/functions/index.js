"use strict";
const { onRequest } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const { makeApp } = require("./app.js");
const { createServer } = require("./server.js");

const CAPTURE_KEY = defineSecret("CAPTURE_KEY");

const app = makeApp({
  // The stored secret can carry a trailing newline from how it was set.
  getKey: () => CAPTURE_KEY.value().trim(),
  createServer,
});

exports.capture = onRequest(
  {
    region: "us-central1",
    secrets: [CAPTURE_KEY],
    maxInstances: 2,
    timeoutSeconds: 30,
    memory: "256MiB",
    invoker: "public",
  },
  app
);
