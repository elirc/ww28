# Graduated practice

**Level 1:** A session expects two parts. Classify part numbers 0, 1, 2, and 3 as valid or invalid. Predict which invalid requests reach storage.

**Level 2:** Explain why the validation belongs before base64 decoding and `writeChunk`. Include one operational consequence of allowing a negative part number into a path builder.

**Level 3:** A valid part 1 already exists and is uploaded again. Predict the repository and storage calls, the `retriedPart` result, and why the schema's unique key matters.

**Level 4:** Parts 1 and 3 exist for an expectedParts value of 3. Predict whether `completeUpload` should mark the file READY. Explain why count alone may be insufficient if malformed values were historically stored.

**Level 5:** Design a provider-backed failure test where storage succeeds but metadata upsert fails. Decide how to clean the orphaned blob and whether the service needs a transaction, compensation, or durable outbox. Keep this separate from the lower-bound fix. Write predictions first, then compare with the concrete answers.