package dev.christopherbell.music.transfer;

import com.mongodb.ConnectionString;
import com.mongodb.WriteConcern;
import com.mongodb.client.MongoClients;
import com.mongodb.client.MongoCollection;
import com.mongodb.client.MongoDatabase;
import com.mongodb.client.model.Filters;
import com.mongodb.client.model.Sorts;
import com.sun.jna.Platform;
import com.sun.jna.platform.win32.Kernel32;
import com.sun.jna.platform.win32.WinBase;
import com.sun.jna.platform.win32.WinDef.DWORD;
import dev.christopherbell.music.transfer.MusicTransferInventory.Entry;
import dev.christopherbell.music.transfer.MusicTransferInventory.Request;
import dev.christopherbell.music.transfer.MusicTransferInventory.Role;
import dev.christopherbell.music.transfer.MusicTransferInventory.Roots;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import org.bson.BsonArray;
import org.bson.BsonDocument;
import org.bson.BsonInt32;
import org.bson.BsonString;
import org.bson.BsonValue;
import org.bson.json.JsonMode;
import org.bson.json.JsonWriterSettings;
import tools.jackson.databind.ObjectMapper;

/** Offline Music transfer command for an isolated, explicitly fenced rehearsal database. */
public final class MusicRevisionTransfer {
  private static final int MAX_FILE_BYTES = 128 * 1024 * 1024;
  private static final ObjectMapper JSON = new ObjectMapper();
  private static final JsonWriterSettings BSON_JSON =
      JsonWriterSettings.builder().outputMode(JsonMode.EXTENDED).build();

  private MusicRevisionTransfer() {}

  public static void main(String[] arguments) {
    try {
      switch (arguments.length == 0 ? "" : arguments[0]) {
        case "source" -> captureSource(arguments);
        case "destination" -> captureDestination(arguments);
        case "preview" -> preview(arguments);
        case "apply" -> apply(arguments);
        default -> throw new IllegalArgumentException("Expected source, destination, preview or apply.");
      }
    } catch (IOException | RuntimeException failure) {
      throw new IllegalStateException("Music revision transfer stopped: " + failure.getClass().getSimpleName());
    }
  }

  private static void captureSource(String[] args) throws IOException {
    requireArguments(args, 6);
    Roots roots = roots(args, 1);
    Fence fence = read(Path.of(args[4]), Fence.class);
    try (var mongo = MongoClients.create(connection())) {
      var docs = readDocuments(collection(mongo.getDatabase("test")));
      var trackRequests = new ArrayList<Request>();
      var assets = new ArrayList<Request>();
      var tracks = new HashMap<String, BsonDocument>();
      for (BsonDocument row : docs) {
        BsonDocument payload = row.getDocument("payload");
        if ("music_track".equals(string(row, "_kind"))) {
          String trackId = id(row);
          tracks.put(trackId, payload);
          if (!present(payload, "missingSince")) {
            trackRequests.add(new Request(Role.TRACK, trackId, string(payload, "path")));
            String artwork = string(payload, "artworkRevision");
            if (artwork != null && "READY".equals(string(payload, "indexStatus"))) {
              assets.add(new Request(Role.ARTWORK, artwork, artwork + ".jpg"));
            }
          }
        }
      }
      var observedTracks = MusicTransferInventory.capture(roots, trackRequests);
      Map<String, Entry> trackFiles = new HashMap<>();
      for (Entry entry : observedTracks.entries()) {
        trackFiles.put(entry.request().id(), entry);
      }
      for (BsonDocument row : docs) {
        if ("music_metadata_edit".equals(string(row, "_kind"))) {
          BsonDocument payload = row.getDocument("payload");
          if ("PREPARED".equals(string(payload, "status"))) {
            throw new IOException("Resolve prepared edits before the source capture.");
          }
          String trackId = string(payload, "trackId");
          BsonDocument track = tracks.get(trackId);
          Entry file = trackFiles.get(trackId);
          if (track != null && file != null && "READY".equals(string(track, "indexStatus"))
              && "APPLIED".equals(string(payload, "status"))
              && payload.getDateTime("expiresAt").getValue() > fence.frozenAtMillis()
              && file.token().equals(string(track, "observedToken"))
              && file.token().equals(string(payload, "replacementObservedToken"))) {
            assets.add(new Request(Role.BACKUP, id(row), string(payload, "backupFileName")));
          }
        }
      }
      var entries = new ArrayList<>(observedTracks.entries());
      entries.addAll(MusicTransferInventory.capture(roots, assets).entries());
      var inventory = new MusicTransferInventory(entries);
      var snapshot = new Snapshot(fence, snapshotDigest(docs), inventory);
      byte[] content = JSON.writeValueAsBytes(snapshot);
      publish(Path.of(args[5]), content);
      System.out.println("Source files: " + entries.size() + " manifest SHA-256: " + digest(content));
    }
  }

  private static void captureDestination(String[] args) throws IOException {
    requireArguments(args, 6);
    var source = read(Path.of(args[4]), Snapshot.class);
    var requests = source.inventory().entries().stream().map(Entry::request).toList();
    var destination = MusicTransferInventory.capture(roots(args, 1), requests);
    byte[] content = JSON.writeValueAsBytes(destination);
    publish(Path.of(args[5]), content);
    System.out.println("Destination files: " + requests.size() + " manifest SHA-256: " + digest(content));
  }

  private static void preview(String[] args) throws IOException {
    requireArguments(args, 6);
    byte[] sourceBytes = readBytes(Path.of(args[1]));
    var source = JSON.readValue(sourceBytes, Snapshot.class);
    byte[] destinationBytes = readBytes(Path.of(args[2]));
    var destination = JSON.readValue(destinationBytes, MusicTransferInventory.class);
    var expectedFence = read(Path.of(args[3]), Fence.class);
    if (!source.fence().equals(expectedFence) || !digest(sourceBytes).equals(args[4])) {
      throw new IOException("The source manifest or transfer fence does not match.");
    }
    var mongoUri = connection();
    try (var mongo = MongoClients.create(mongoUri)) {
      var database = mongo.getDatabase("test");
      var docs = readDocuments(collection(database));
      if (!snapshotDigest(docs).equals(source.databaseSha256())) {
        throw new IOException("Copied Music records do not match the fenced source snapshot.");
      }
      var changes = MusicRevisionReconciler.preview(docs, source.inventory(), destination,
          Instant.ofEpochMilli(expectedFence.frozenAtMillis()));
      var replacements = new HashMap<BsonValue, BsonDocument>();
      for (var change : changes) {
        replacements.put(change.before().get("_id"), change.after());
      }
      var databaseIdentity = database.runCommand(new BsonDocument("listCollections",
          new BsonInt32(1)), BsonDocument.class);
      String musicCollectionId = collectionId(databaseIdentity);
      var records = docs.stream().map(before -> new GuardedRecord(before.toJson(BSON_JSON),
          replacements.getOrDefault(before.get("_id"), before).toJson(BSON_JSON))).toList();
      var journal = new Journal(expectedFence, mongoUri.getHosts().getFirst(), musicCollectionId,
          digest(destinationBytes), records);
      byte[] content = JSON.writeValueAsBytes(journal);
      publish(Path.of(args[5]), content);
      System.out.println("Proposed changes: " + changes.size() + " journal SHA-256: " + digest(content));
    }
  }

  private static void apply(String[] args) throws IOException {
    requireArguments(args, 8);
    Path journalPath = Path.of(args[1]).toAbsolutePath().normalize();
    byte[] contents = readBytes(journalPath);
    if (!digest(contents).equals(args[2])) {
      throw new IOException("The journal does not match the separately approved digest.");
    }
    var journal = JSON.readValue(contents, Journal.class);
    var expectedFence = read(Path.of(args[3]), Fence.class);
    byte[] inventoryBytes = readBytes(Path.of(args[4]));
    if (!journal.fence().equals(expectedFence)
        || !digest(inventoryBytes).equals(journal.destinationSha256())) {
      throw new IOException("Destination evidence does not match the approved journal.");
    }
    var inventory = JSON.readValue(inventoryBytes, MusicTransferInventory.class);
    var selectedFiles = inventory.entries().stream().map(Entry::request).toList();
    Roots roots = roots(args, 5);
    var mongoUri = connection();
    if (!mongoUri.getHosts().getFirst().equals(journal.destinationHost())) {
      throw new IOException("The connected database is not the reviewed destination.");
    }
    Path lockPath = journalPath.resolveSibling(".music-transfer-" + journal.collectionId() + ".lock");
    try (var lockFile = FileChannel.open(lockPath, StandardOpenOption.CREATE,
            StandardOpenOption.WRITE, LinkOption.NOFOLLOW_LINKS);
        var lock = lockFile.tryLock();
        var mongo = MongoClients.create(mongoUri)) {
      if (lock == null) {
        throw new IOException("Another transfer is applying the journal.");
      }
      var database = mongo.getDatabase("test");
      var identity = database.runCommand(new BsonDocument("listCollections",
          new BsonInt32(1)), BsonDocument.class);
      if (!collectionId(identity).equals(journal.collectionId())) {
        throw new IOException("The reviewed destination collection was replaced.");
      }
      if (!MusicTransferInventory.capture(roots, selectedFiles).equals(inventory)) {
        throw new IOException("A destination file changed after the approved preview.");
      }
      var music = collection(database);
      validateSnapshot(music, journal.records(), false);
      int updated = 0;
      for (GuardedRecord record : journal.records()) {
        var before = BsonDocument.parse(record.before());
        var after = BsonDocument.parse(record.after());
        if (!record.before().equals(record.after())) {
          var id = Filters.eq("_id", before.get("_id"));
          var root = new BsonArray(List.of(new BsonString("$$ROOT"), new BsonDocument("$literal", before)));
          var exact = Filters.expr(new BsonDocument("$eq", root));
          long count = music.replaceOne(Filters.and(id, exact), after).getMatchedCount();
          if (count == 0 && !sameRecord(music.find(id).first(), record.after())) {
            throw new IOException("A Music record changed during reconciliation.");
          }
          updated += (int) count;
        }
      }
      validateSnapshot(music, journal.records(), true);
      if (!MusicTransferInventory.capture(roots, selectedFiles).equals(inventory)) {
        throw new IOException("A destination file changed during reconciliation.");
      }
      if (!read(Path.of(args[3]), Fence.class).equals(expectedFence)) {
        throw new IOException("The transfer fence changed during reconciliation.");
      }
      System.out.println("Verified Music reconciliation. Newly updated records: " + updated);
    }
  }

  private static void validateSnapshot(
      MongoCollection<BsonDocument> collection, List<GuardedRecord> records, boolean requireAfter)
      throws IOException {
    List<BsonDocument> current = readDocuments(collection);
    if (current.size() != records.size()) {
      throw new IOException("The destination Music record inventory changed.");
    }
    for (int index = 0; index < records.size(); index++) {
      var actual = current.get(index);
      var record = records.get(index);
      if (!sameRecord(actual, record.after()) && (requireAfter || !sameRecord(actual, record.before()))) {
        throw new IOException("A destination Music record differs from the journal.");
      }
    }
  }

  private static boolean sameRecord(BsonDocument actual, String expected) {
    return actual != null && actual.toJson(BSON_JSON).equals(expected);
  }

  private static String collectionId(BsonDocument listing) throws IOException {
    for (BsonValue metadata : listing.getDocument("cursor").getArray("firstBatch")) {
      BsonDocument entry = metadata.asDocument();
      if ("music".equals(string(entry, "name"))) {
        return HexFormat.of().formatHex(entry.getDocument("info").getBinary("uuid").getData());
      }
    }
    throw new IOException("The destination Music collection identity is unavailable.");
  }

  private static MongoCollection<BsonDocument> collection(MongoDatabase database) {
    return database.getCollection("music", BsonDocument.class)
        .withWriteConcern(WriteConcern.MAJORITY.withJournal(true));
  }

  private static List<BsonDocument> readDocuments(MongoCollection<BsonDocument> music)
      throws IOException {
    var records = new ArrayList<BsonDocument>();
    long characters = 0;
    for (BsonDocument record : music.find().sort(Sorts.ascending("_id"))
        .limit(MusicTransferInventory.MAX_ENTRIES + 1)) {
      characters += record.toJson(BSON_JSON).length();
      if (records.size() == MusicTransferInventory.MAX_ENTRIES || characters > MAX_FILE_BYTES / 4L) {
        throw new IOException("The Music database snapshot exceeds its safe size.");
      }
      records.add(record);
    }
    return records;
  }

  private static String snapshotDigest(List<BsonDocument> documents) {
    MessageDigest digest = sha256();
    for (BsonDocument document : documents) {
      digest.update(document.toJson(BSON_JSON).getBytes(StandardCharsets.UTF_8));
      digest.update((byte) '\n');
    }
    return HexFormat.of().formatHex(digest.digest());
  }

  private static ConnectionString connection() {
    String raw = System.getenv("CBELL_MUSIC_TRANSFER_MONGO_URI");
    if (raw == null || !raw.matches("mongodb://127\\.0\\.0\\.1:[0-9]{1,5}/test")) {
      throw new IllegalArgumentException("Only a disposable loopback test database is permitted.");
    }
    ConnectionString connection = new ConnectionString(raw);
    if (connection.getHosts().getFirst().equals("127.0.0.1:27017")) {
      throw new IllegalArgumentException("The default MongoDB port is not permitted.");
    }
    return connection;
  }

  private static Roots roots(String[] args, int start) {
    return new Roots(Path.of(args[start]), Path.of(args[start + 1]), Path.of(args[start + 2]));
  }

  private static void requireArguments(String[] args, int count) {
    if (args.length != count) {
      throw new IllegalArgumentException("Music transfer command arguments are incomplete.");
    }
  }

  private static String id(BsonDocument document) {
    return string(document.getDocument("_id"), "legacyId");
  }

  private static boolean present(BsonDocument document, String field) {
    return document.containsKey(field) && !document.get(field).isNull();
  }

  private static String string(BsonDocument document, String field) {
    return present(document, field) ? document.getString(field).getValue() : null;
  }

  private static <T> T read(Path file, Class<T> type) throws IOException {
    return JSON.readValue(readBytes(file), type);
  }

  private static byte[] readBytes(Path file) throws IOException {
    if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) {
      throw new IOException("Transfer evidence must be an ordinary file.");
    }
    try (var stream = Files.newInputStream(file, LinkOption.NOFOLLOW_LINKS)) {
      byte[] data = stream.readNBytes(MAX_FILE_BYTES + 1);
      if (data.length > MAX_FILE_BYTES) {
        throw new IOException("Transfer evidence exceeds its safe size.");
      }
      return data;
    }
  }

  private static void publish(Path destination, byte[] contents) throws IOException {
    if (contents.length > MAX_FILE_BYTES) {
      throw new IOException("Transfer evidence exceeds its safe size.");
    }
    Path path = destination.toAbsolutePath().normalize();
    Path staged = Files.createTempFile(path.getParent(), ".music-transfer-", ".tmp");
    try {
      try (var file = FileChannel.open(staged, StandardOpenOption.WRITE)) {
        ByteBuffer bytes = ByteBuffer.wrap(contents);
        while (bytes.hasRemaining()) {
          file.write(bytes);
        }
        file.force(true);
      }
      if (Platform.isWindows()) {
        if (!Kernel32.INSTANCE.MoveFileEx(staged.toString(), path.toString(),
            new DWORD(WinBase.MOVEFILE_WRITE_THROUGH))) {
          throw new IOException("The transfer evidence could not be committed without overwrite.");
        }
      } else {
        Files.createLink(path, staged);
        try (var parent = FileChannel.open(path.getParent(), StandardOpenOption.READ)) {
          parent.force(true);
        }
      }
    } finally {
      Files.deleteIfExists(staged);
    }
  }

  private static String digest(byte[] bytes) {
    return HexFormat.of().formatHex(sha256().digest(bytes));
  }

  private static MessageDigest sha256() {
    try {
      return MessageDigest.getInstance("SHA-256");
    } catch (NoSuchAlgorithmException impossible) {
      throw new IllegalStateException("SHA-256 is unavailable.", impossible);
    }
  }

  record Fence(String transferId, long frozenAtMillis) {
    Fence {
      if (transferId == null || !transferId.matches("[a-f0-9]{32}") || frozenAtMillis <= 0) {
        throw new IllegalArgumentException("The stopped-writer transfer fence is invalid.");
      }
    }
  }

  record Snapshot(Fence fence, String databaseSha256, MusicTransferInventory inventory) {}

  record GuardedRecord(String before, String after) {}

  record Journal(Fence fence, String destinationHost, String collectionId, String destinationSha256,
      List<GuardedRecord> records) {}
}
