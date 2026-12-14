// Runner.gs - maintenance runner for the CW Team Portal backend (was CW Solicitations). Sep 5 2026.
// The editor's function picker is unreliable under automation, so this file's FIRST function is
// what the Run button fires when Runner.gs is open. Edit the body, save, Run, then put it back to
// the no-op. Never deploy anything that depends on it.
// Sep 24 2026: used for the one-workbook-per-subject split (cwBooksMigrate / cwBooksVerify /
// cwBooksArchiveOld in Books.gs). Oct 8 2026: used for niDigestInstall / niDigestPreview
// Oct 30 2026: used to prove ovCheckMeta_ / ovBuildPdf_ on a v2 porter checklist. Body is the no-op again.
// (NightDigest.gs). Oct 20 2026: used for cwInstallDigestTrigger (10am/6pm). Oct 28 2026: used for niWarmInstall and the crew-check test send. Body is the no-op again.
// Nov 2 2026: used for cwDigestSetup / cwDigestPreview / cwInstallDigestTrigger (one 10:05 tick, 7am night trigger removed). Body is the no-op again.
// Nov 3 2026: used for supplyResend_ (hit the day quota) and supplyResendInstall (hourly retry trigger). Body is the no-op again.
// Nov 15 2026: used to check the rollup market fix (cwFsmMarket_ / cwWorkTicketMarket_). Body is the no-op again.
// Nov 22 2026: used to check the night recap changes (niAcks_, alNight_, the rebuilt email) and to send niDigestPreview. Also set SendConfig digest_hour to 7 and ran cwInstallDigestTrigger (one 7:05 tick). Body is the no-op again.
// Dec 3 2026: used for lcrSetupRun (LedgerRequests.gs book and folder), then to clear the build test request and set Config live TRUE. Body is the no-op again.
// Dec 2 2026: used to clear 64 night-manager crew names (profile people and non-names) from the Cleaner Tracker; rows kept on the Cleared NM Names tab. Body is the no-op again.
// Dec 3 2026: used to dry run the action-items-only night alert rule (alNight_, nidBlock_, niAttn_) before deploying it. Body is the no-op again.
// Dec 10 2026: used to preview the open-items-only rollup (cwOpenHubItems_, cwDigestPreview). Body is the no-op again.
// Dec 14 2026: SendConfig digest_hour was 7 (left from Nov 22); set back to 10, reran cwInstallDigestTrigger (10:05 tick), reset L1 so today's weekly resends at 10, previewed with postings and vendor replies dropped from the rollup. Body is the no-op again.
function cwRunNow() {
  Logger.log('cwRunNow: nothing to run. Edit the body in Runner.gs, save, Run, then restore this no-op.');
}
