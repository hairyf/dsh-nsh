import { expect, test } from "bun:test";
import { readLocalFootprint } from "../../shared/local-footprint";

const unknown = {
  unpackedBytes: null,
  freeStorageBytes: null,
  totalMemoryBytes: null,
  availableMemoryBytes: null,
  requiredStorageBytes: null,
};

test("absent, rejecting and malformed local probes leave every measurement unknown", async () => {
  expect(await readLocalFootprint({})).toEqual(unknown);
  expect(
    await readLocalFootprint({
      localFootprint: async () => {
        throw new Error("unsupported");
      },
    }),
  ).toEqual(unknown);
  for (const raw of [
    "",
    "{",
    "null",
    "{}",
    '{"unpackedBytes":0,"totalMemoryBytes":0,"freeStorageBytes":-1}',
  ]) {
    expect(await readLocalFootprint({ localFootprint: async () => raw })).toEqual(unknown);
  }
});

test("real zero availability is not missing and full install headroom rounds up", async () => {
  const report = {
    unpackedBytes: 101,
    freeStorageBytes: 0,
    totalMemoryBytes: 2 ** 33,
    availableMemoryBytes: 0,
  };
  const probe = { localFootprint: async () => JSON.stringify(report) };
  expect(await readLocalFootprint(probe)).toEqual({ ...report, requiredStorageBytes: 117 });
  report.freeStorageBytes = 117;
  expect((await readLocalFootprint(probe)).freeStorageBytes).toBe(117);
});

test("invalid values do not poison independent metrics or imply a space requirement", async () => {
  const localFootprint = async () =>
    JSON.stringify({
      unpackedBytes: "500",
      freeStorageBytes: 1.5,
      totalMemoryBytes: 100,
      availableMemoryBytes: 101,
    });
  expect(await readLocalFootprint({ localFootprint })).toEqual({
    ...unknown,
    totalMemoryBytes: 100,
  });
  expect(
    await readLocalFootprint({
      localFootprint: async () =>
        JSON.stringify({
          freeStorageBytes: 2048,
          unpackedBytes: 2 ** 53,
          availableMemoryBytes: 512,
        }),
    }),
  ).toEqual({ ...unknown, freeStorageBytes: 2048, availableMemoryBytes: 512 });
});
