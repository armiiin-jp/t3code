# Windows startup verification

Use this before publishing either channel. A build can successfully migrate SQLite, then crash during provider registration. An older installer may reject the upgraded database. Test the full startup path with the providers that exercise the fork.

## Prepare isolated profiles

- Use a fresh private temporary directory outside the checkout. Locate the candidate's `win-unpacked` directory from its retained build stage. Verify `resources/app-update.yml` targets `armiiin-jp/t3code`. Use the executable and `resources/server.asar` from that same directory. For an existing installer without a matching stage, extract it in isolation.
- Start with an empty profile and a separate upgrade profile. For the latter, take a consistent SQLite backup of the **previous supported build's** `userdata/statev2.sqlite` using a read-only source, or generate a fixture with that build in isolation. When repairing a broken release, also test its already-migrated schema. If new migrations are present, prove the upgrade fixture starts below them. Record the starting migration ID and name, plus a thread count.
- Never point the candidate at the live home, use a link to it, or copy a live SQLite file without accounting for its WAL. Never alter the source. Disable scheduled tasks in the copy before startup. Use a sanitized fixture if other pending work could run. Do not import credentials, tokens, pairing state or runtime files.
- In each temporary home, create `userdata/settings.json` with at least these explicit instances. Replace each placeholder with a distinct, absolute temporary path using a JSON serializer. Additional GapCode accounts otherwise default to the user's `.gapcode-t3` directory even when `GAPCODE_HOME` is set. Confirm the current settings schema and that the server actually loads these instances.

```json
{
  "providerInstances": {
    "codex": { "driver": "codex", "enabled": true, "config": { "homePath": "<codex-home>" } },
    "gapcode": { "driver": "gapcode", "enabled": true, "config": { "homePath": "<gapcode-home>" } },
    "gapcode_work": {
      "driver": "gapcode",
      "enabled": true,
      "config": { "homePath": "<work-home>" }
    }
  }
}
```

## Run and evaluate

1. In a bounded child process set `ELECTRON_RUN_AS_NODE=1`, `T3CODE_HOME` to the absolute temporary home, and `CODEX_HOME` and `GAPCODE_HOME` to isolated paths. Launch the staged desktop executable with the following arguments, substituting absolute paths and an unused loopback port. Capture its PID and private logs. Never print pairing URLs or secrets.

   ```text
   "<win-unpacked>/resources/server.asar/apps/server/dist/bin.mjs" serve --host 127.0.0.1 --port <port> --base-dir "<temporary-home>"
   ```

2. Require a fresh `userdata/server-runtime.json` matching the child PID, requested port and candidate version. Require HTTP 200 from that process on loopback and confirm the provider registry contains both GapCode instances with the GapCode driver. Use the local client provider list or authenticated server snapshot. An unavailable CLI may be expected on a clean machine. A missing adapter, missing service, initialization error, migration failure, crash, restart loop or readiness timeout fails the gate. Inspect stderr and server logs even on HTTP success.
3. Stop only the child you launched. Check SQLite `PRAGMA quick_check`, the expected migration IDs and names against the candidate registry, and preservation of fixture threads. Restart the same package on the upgraded profile and repeat readiness and provider checks. Verify the migration history remains stable. Never remove indexes or migration rows to make the test pass.
4. Record the candidate SHA, version, fixture migration range, readiness, provider results and restart outcome without personal data. Clean up only the temporary profiles and processes you created, including on failure. Missing evidence blocks publication.
