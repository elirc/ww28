# Trace lab

| Input | Range result | Storage | Repository | Expected response |
|---|---|---|---|---|
| part 0, expected 2 | reject lower bound | none | session/file reads only | validation error |
| part -1, expected 2 | reject lower bound | none | session/file reads only | validation error |
| part 3, expected 2 | reject upper bound | none | session/file reads only | validation error |
| part 2 retry, expected 2 | accept | delete then write | upsert existing id | retriedPart true |
| part 1, expected 2 | accept | write part 1 | upsert part 1 | uploadedPartCount response |

The important observation is that invalid rows never create a storage artifact. For the valid row, `findChunkByPart` precedes the write so retry replacement can delete the old chunk first. The table traces only `uploadPart`; `completeUpload` has its own count, contiguity, recorded size, quota, and lifecycle checks. Run [the test](../tests/runtime-upload-bounds.test.mjs) and compare its call arrays with the table. The fifth fixture retries part 2, checks its existing id is retained, and observes delete, write, then upsert. A live trace should include tenant id on every repository and storage call, because a correct range check does not replace tenant isolation. The staged evidence proves control flow with doubles and does not prove filesystem durability or database uniqueness.