const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const { parseRateConfirmation, parseMoney, parseCityState } = require("../ratecon_reader.js");
const CLI = path.join(__dirname, "..", "ratecon_reader.js");

test("parses load number with hash variant", () => {
  const data = parseRateConfirmation("Load #: RC-88412\n");
  assert.equal(data.loadNumber, "RC-88412");
});

test("parses load number with Load No variant", () => {
  const data = parseRateConfirmation("Load No. 99177\n");
  assert.equal(data.loadNumber, "99177");
});

test("parses broker name and MC number", () => {
  const data = parseRateConfirmation("Broker: Lone Star Freight LLC\nMC #: 1234567\n");
  assert.equal(data.brokerName, "Lone Star Freight LLC");
  assert.equal(data.brokerMc, "1234567");
});

test("parses broker name variant and MC Number variant", () => {
  const data = parseRateConfirmation("Broker Name: Blue Ridge Logistics\nMC Number: 765432\n");
  assert.equal(data.brokerName, "Blue Ridge Logistics");
  assert.equal(data.brokerMc, "765432");
});

test("parses origin and destination with comma state", () => {
  const data = parseRateConfirmation("Origin: Dallas, TX\nDestination: Atlanta, GA\n");
  assert.deepEqual(data.origin, { city: "Dallas", state: "TX", raw: "Dallas, TX" });
  assert.deepEqual(data.destination, { city: "Atlanta", state: "GA", raw: "Atlanta, GA" });
});

function parseBrowserCore(text) {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const core = html.match(/<script id="core">([\s\S]*?)<\/script>/);
  assert.ok(core);
  const sandbox = { window: {} };
  vm.runInNewContext(core[1], sandbox);
  return JSON.parse(sandbox.window.runTool(text, { format: "json" }));
}

const sampleOrigin = { city: "Example Point", state: "AA", raw: "Example Point, AA" };
const sampleDestination = { city: "Sample Ridge", state: "BB", raw: "Sample Ridge BB" };
const standardOrigin = { city: "Fiction Port", state: "CC", raw: "Fiction Port, CC" };
const standardDestination = { city: "Demo Bluff", state: "DD", raw: "Demo Bluff, DD" };

for (const [name, parse] of [["CLI parser", parseRateConfirmation], ["browser core", parseBrowserCore]]) {
  test(name + " fills route from Shipper and Receiver", () => {
    const otherFields = "Load #: SYNTHETIC-1\nTotal: $123.00\nMiles: 10\nDetention: test note\n";
    const data = parse(otherFields + "Shipper: Example Point, AA 00000\nReceiver: Sample Ridge BB\n");
    assert.deepEqual(data, { ...parse(otherFields), origin: sampleOrigin, destination: sampleDestination });
  });

  test(name + " fills route from Shipper and Consignee", () => {
    const data = parse("  sHiPpEr - Example Point, AA\r\nCONSIGNEE Sample Ridge BB\r\n");
    assert.deepEqual(data.origin, sampleOrigin);
    assert.deepEqual(data.destination, sampleDestination);
  });

  test(name + " keeps standard route labels before or after aliases", () => {
    const aliases = "Shipper: Example Point, AA\nReceiver: Sample Ridge BB\n";
    const explicit = "Origin: Fiction Port, CC\nDestination: Demo Bluff, DD\n";
    for (const text of [aliases + explicit, explicit + aliases]) {
      const data = parse(text);
      assert.deepEqual(data.origin, standardOrigin);
      assert.deepEqual(data.destination, standardDestination);
    }
    const from = parse(aliases + "Pickup Location: Fiction Port, CC\n");
    assert.deepEqual(from.origin, standardOrigin);
    assert.deepEqual(from.destination, sampleDestination);
    const to = parse("Delivery Location: Demo Bluff, DD\n" + aliases);
    assert.deepEqual(to.origin, sampleOrigin);
    assert.deepEqual(to.destination, standardDestination);
  });

  test(name + " fills only nonempty route alias values", () => {
    const data = parse("Shipper:\nReceiver: \nShipper: Example Point, AA\nConsignee: Sample Ridge BB\nReceiver: Demo Bluff, DD\n");
    assert.deepEqual(data.origin, sampleOrigin);
    assert.deepEqual(data.destination, sampleDestination);
    assert.equal(parse("Shipper: Example Point, AA").destination, null);
    assert.equal(parse("Receiver: Sample Ridge BB").origin, null);
  });

  test(name + " ignores embedded and non-label route alias words", () => {
    const data = parse(
      "Note: Shipper: Example Point, AA\nShippers: Example Point, AA\nShipper Contact: Not a city\n" +
      "Note: Receiver: Sample Ridge BB\nReceivers: Sample Ridge BB\nConsignee Name: Not a city\n"
    );
    assert.equal(data.origin, null);
    assert.equal(data.destination, null);
  });
}

test("CLI check accepts synthetic Shipper and Receiver route aliases", () => {
  const result = spawnSync(process.execPath, [CLI, "--check"], {
    input: "Load #: SYNTHETIC-1\nShipper: Example Point, AA\nReceiver: Sample Ridge BB\nTotal: $123.00\n",
    encoding: "utf8",
  });
  assert.equal(result.status, 0);
  const data = JSON.parse(result.stdout);
  assert.deepEqual(data.origin, sampleOrigin);
  assert.deepEqual(data.destination, sampleDestination);
});

test("parses pickup and delivery location variants without dates", () => {
  const data = parseRateConfirmation("Pickup Location: Houston TX 77001\nDelivery Location: Memphis, TN\n");
  assert.equal(data.origin.city, "Houston");
  assert.equal(data.origin.state, "TX");
  assert.equal(data.destination.city, "Memphis");
  assert.equal(data.pickupDate, null);
  assert.equal(data.deliveryDate, null);
});

test("parses pickup and delivery dates", () => {
  const data = parseRateConfirmation("Pick Up Date: 10/28/2026\nDelivery Date: 10/30/2026\n");
  assert.equal(data.pickupDate, "10/28/2026");
  assert.equal(data.deliveryDate, "10/30/2026");
});

test("parses ISO dates", () => {
  const data = parseRateConfirmation("Pick Up: 2026-11-02\nDelivery: 2026-11-04\n");
  assert.equal(data.pickupDate, "2026-11-02");
  assert.equal(data.deliveryDate, "2026-11-04");
});

test("parses money with dollar sign and commas", () => {
  assert.equal(parseMoney("$1,850.00"), 1850);
  assert.equal(parseMoney("1234.50"), 1234.5);
});

test("parses total rate, linehaul and fuel surcharge", () => {
  const data = parseRateConfirmation("Total Rate: $1,850.00\nLinehaul: $1,650.00\nFuel Surcharge: $200.00\n");
  assert.equal(data.totalRate, 1850);
  assert.equal(data.linehaul, 1650);
  assert.equal(data.fuelSurcharge, 200);
});

test("bare Rate line becomes the total rate", () => {
  const data = parseRateConfirmation("Rate: 1450.00\n");
  assert.equal(data.totalRate, 1450);
});

test("parses miles, weight and commodity", () => {
  const data = parseRateConfirmation("Miles: 820\nWeight: 42000 lbs\nCommodity: Paper rolls\n");
  assert.equal(data.miles, 820);
  assert.equal(data.weight, 42000);
  assert.equal(data.commodity, "Paper rolls");
});

test("collects detention and layover notes", () => {
  const data = parseRateConfirmation("Detention: $75 per hour after 2 hours.\nLayover note: Layover pays $250 per day.\n");
  assert.equal(data.notes.length, 2);
  assert.match(data.notes[0], /Detention/);
});

test("missing fields stay null", () => {
  const data = parseRateConfirmation("Load #: X1\n");
  assert.equal(data.origin, null);
  assert.equal(data.totalRate, null);
});

test("parses city state without a comma", () => {
  assert.deepEqual(parseCityState("Houston TX"), { city: "Houston", state: "TX", raw: "Houston TX" });
});

test("strips a ZIP code from a city state value", () => {
  assert.equal(parseCityState("Houston TX 77001").city, "Houston");
  assert.equal(parseCityState("Houston TX 77001").state, "TX");
});

test("parses the first example file end to end", () => {
  const text = fs.readFileSync(path.join(__dirname, "..", "examples", "ratecon1.txt"), "utf8");
  const data = parseRateConfirmation(text);
  assert.equal(data.loadNumber, "RC-88412");
  assert.equal(data.origin.city, "Dallas");
  assert.equal(data.destination.city, "Atlanta");
  assert.equal(data.totalRate, 1850);
  assert.equal(data.miles, 820);
  assert.equal(data.notes.length, 1);
});

test("parses the second example file end to end", () => {
  const text = fs.readFileSync(path.join(__dirname, "..", "examples", "ratecon2.txt"), "utf8");
  const data = parseRateConfirmation(text);
  assert.equal(data.loadNumber, "99177");
  assert.equal(data.origin.city, "Houston");
  assert.equal(data.destination.city, "Memphis");
  assert.equal(data.totalRate, 1450);
  assert.equal(data.pickupDate, "2026-11-02");
  assert.equal(data.notes.length, 1);
});

test("CLI prints JSON by default", () => {
  const out = execFileSync(process.execPath, [CLI, path.join(__dirname, "..", "examples", "ratecon1.txt")], { encoding: "utf8" });
  const data = JSON.parse(out);
  assert.equal(data.loadNumber, "RC-88412");
  assert.equal(data.totalRate, 1850);
});

test("CLI reads stdin when no file is given", () => {
  const out = execFileSync(process.execPath, [CLI], { input: "Load #: A1\nOrigin: Dallas, TX\nDestination: Atlanta, GA\nTotal: $900.00\n", encoding: "utf8" });
  assert.equal(JSON.parse(out).loadNumber, "A1");
});

test("CLI summary is human readable", () => {
  const out = execFileSync(process.execPath, [CLI, "--summary", path.join(__dirname, "..", "examples", "ratecon1.txt")], { encoding: "utf8" });
  assert.match(out, /Dallas, TX -> Atlanta, GA/);
  assert.match(out, /\$1850\.00/);
});

const CSV_HEADER = "loadNumber,origin,destination,pickupDate,deliveryDate,miles,totalRate";

test("CLI CSV quotes commas and embedded quotes in stdin fields", () => {
  const input = [
    "Load #: DEMO-1",
    'Origin: Sample "East", TX',
    "Destination: Demo WA",
    "Pickup Date: July 1, 2026",
    "Delivery Date: 2026-07-03",
    "Miles: 0",
    "Total Rate: $1,240.50",
  ].join("\n");
  const out = execFileSync(process.execPath, [CLI, "--csv", "--check"], { input, encoding: "utf8" });
  assert.equal(out, CSV_HEADER + '\nDEMO-1,"Sample ""East"", TX",Demo WA,"July 1, 2026",2026-07-03,0,1240.5\n');
});

test("CLI CSV prints one header for files and stdin and checks every row", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ratecon-csv-"));
  try {
    const first = path.join(dir, "first.txt");
    const last = path.join(dir, "last.txt");
    const route = "Origin: A TX\nDestination: B CA\nTotal Rate: 0\n";
    const full = route + "Miles: 0\nLinehaul: 0\nFuel Surcharge: 0\n";
    fs.writeFileSync(first, "Load #: FIRST\n" + route);
    fs.writeFileSync(last, "Load #: LAST\n" + full);
    const result = spawnSync(process.execPath, [CLI, "--csv", "--check", "--strict", first, "-", last], {
      input: "Load #: STDIN\n" + full,
      encoding: "utf8",
    });
    assert.equal(result.status, 1);
    assert.equal(result.stderr, first + ": missing required fields: linehaul, fuelSurcharge, miles\n");
    assert.equal(result.stdout, [
      CSV_HEADER,
      "FIRST,A TX,B CA,,,,0",
      "STDIN,A TX,B CA,,,0,0",
      "LAST,A TX,B CA,,,0,0",
      "",
    ].join("\n"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI CSV rejects conflicting output modes", () => {
  for (const flag of ["--json", "--summary"]) {
    const result = spawnSync(process.execPath, [CLI, flag, "--csv"], { encoding: "utf8" });
    assert.equal(result.status, 2);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /--csv cannot be combined/);
  }
});

test("CLI check exits 1 when required fields are missing", () => {
  const result = spawnSync(process.execPath, [CLI, "--check"], { input: "Load #: A1\n", encoding: "utf8" });
  assert.equal(result.status, 1);
});

test("CLI check exits 0 when required fields are present", () => {
  const result = spawnSync(process.execPath, [CLI, "--check"], {
    input: "Load #: A1\nOrigin: Dallas, TX\nDestination: Atlanta, GA\nTotal: $900.00\n",
    encoding: "utf8",
  });
  assert.equal(result.status, 0);
});

test("CLI check passes when standard fields are present without strict fields", () => {
  const result = spawnSync(process.execPath, [CLI, "--check"], {
    input: "Load #: A1\nOrigin: Dallas, TX\nDestination: Atlanta, GA\nTotal: $900.00\n",
    encoding: "utf8",
  });
  assert.equal(result.status, 0);
});

test("CLI strict check fails when linehaul, fuel surcharge and miles are missing", () => {
  const result = spawnSync(process.execPath, [CLI, "--check", "--strict"], {
    input: "Load #: A1\nOrigin: Dallas, TX\nDestination: Atlanta, GA\nTotal: $900.00\n",
    encoding: "utf8",
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /missing required fields: linehaul, fuelSurcharge, miles/);
});

test("CLI strict check passes when all strict fields are present", () => {
  const result = spawnSync(process.execPath, [CLI, "--strict", "--check"], {
    input: "Load #: A1\nOrigin: Dallas, TX\nDestination: Atlanta, GA\nTotal: $900.00\nLinehaul: $700.00\nFuel Surcharge: $200.00\nMiles: 820\n",
    encoding: "utf8",
  });
  assert.equal(result.status, 0);
});
