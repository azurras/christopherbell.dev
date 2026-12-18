const crypto = require("crypto");
const app = db;
const result = {};
for (const info of app.getCollectionInfos().sort((a, b) => a.name.localeCompare(b.name))) {
  if (info.type !== "collection") throw Error("Unexpected non-collection: " + info.name);
  const collection = app.getCollection(info.name);
  const hash = crypto.createHash("sha256");
  let count = 0;
  collection.find().sort({ _id: 1 }).forEach(doc => {
    hash.update(EJSON.stringify(doc, { relaxed: false }) + "\n");
    count++;
  });
  const indexes = collection.getIndexes().sort((a, b) => a.name.localeCompare(b.name));
  result[info.name] = { count, sha256: hash.digest("hex"), options: info.options, indexes };
}
print(EJSON.stringify(result, { relaxed: false }));
