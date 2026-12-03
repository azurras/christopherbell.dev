# Rehearse Music revision transfer

The website JAR has an offline music-transfer command. Use it on isolated fixture databases.
Set CBELL_MUSIC_TRANSFER_MONGO_URI to the exact loopback test database on a non-default port.
The command runs without starting Spring or the website. It does not enable a production transfer.

Stop fixture applications and other writers before capture. Keep them stopped through final
verification. Store the evidence in an operator-owned directory on the protected volume.
Restrict access to the directory because the journal contains Music database records.

Create a fence document with a unique 32-character lowercase hexadecimal transferId and the
frozenAtMillis timestamp in UTC epoch milliseconds. Use the same fence document at capture,
preview and apply. It records the operator-confirmed fence. The command does not stop processes.

1. Run java -jar website.jar music-transfer source TRACKS BACKUPS ARTWORK FENCE SOURCE.
2. Copy the fixture files and database records to the destination. Keep the source manifest and
   its SHA-256 separately from the copy.
3. Run java -jar website.jar music-transfer destination TRACKS BACKUPS ARTWORK SOURCE DESTINATION.
4. Run java -jar website.jar music-transfer preview SOURCE DESTINATION FENCE SOURCE_SHA JOURNAL.
5. Review the change count and the protected evidence. Keep the approved journal SHA-256 separately.
6. Run java -jar website.jar music-transfer apply JOURNAL JOURNAL_SHA FENCE DESTINATION TRACKS
   BACKUPS ARTWORK. Use the same roots as in step 3.
7. Compare the resulting state and check playback before restoring write access.

Use unique names for the evidence outputs. Publication fails if an output exists. Repeat an
interrupted apply with the same approved journal. It resumes only when each record still matches
its expected before or after value. Leave the destination fenced if evidence diverges. Retain the
journal and restore a verified database and filesystem pair before attempting a fresh transfer.
