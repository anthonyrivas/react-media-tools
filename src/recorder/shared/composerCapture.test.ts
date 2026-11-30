import { afterEach, describe, expect, it, vi } from "vitest";
import { isUserRefusal, requestDisplay } from "./composerCapture";

function domError(name: string): Error {
  const error = new Error(name);
  error.name = name;
  return error;
}

function stubDisplayMedia(impl: (constraints: DisplayMediaStreamOptions) => Promise<MediaStream>) {
  const getDisplayMedia = vi.fn(impl);
  vi.stubGlobal("navigator", { userAgent: "Chrome", mediaDevices: { getDisplayMedia } });
  return getDisplayMedia;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("requestDisplay", () => {
  it("asks once with audio when the browser allows it", async () => {
    const stream = {} as MediaStream;
    const getDisplayMedia = stubDisplayMedia(async () => stream);

    await expect(requestDisplay(true)).resolves.toBe(stream);
    expect(getDisplayMedia).toHaveBeenCalledTimes(1);
    expect(getDisplayMedia.mock.calls[0]?.[0].audio).toBeTruthy();
  });

  it("retries without audio when the audio request is not supported", async () => {
    const stream = {} as MediaStream;
    const getDisplayMedia = stubDisplayMedia(async (constraints) => {
      if (constraints.audio) throw new TypeError("audio not supported");
      return stream;
    });

    await expect(requestDisplay(true)).resolves.toBe(stream);
    expect(getDisplayMedia).toHaveBeenCalledTimes(2);
    expect(getDisplayMedia.mock.calls[1]?.[0].audio).toBe(false);
  });

  it.each(["NotAllowedError", "SecurityError"])(
    "does not open the picker again after %s",
    async (name) => {
      const getDisplayMedia = stubDisplayMedia(async () => {
        throw domError(name);
      });

      await expect(requestDisplay(true)).rejects.toThrow(name);
      expect(getDisplayMedia).toHaveBeenCalledTimes(1);
    },
  );

  it("does not retry when audio was not requested", async () => {
    const getDisplayMedia = stubDisplayMedia(async () => {
      throw new TypeError("nope");
    });

    await expect(requestDisplay(false)).rejects.toThrow("nope");
    expect(getDisplayMedia).toHaveBeenCalledTimes(1);
  });
});

describe("isUserRefusal", () => {
  it("is false for other errors and non-errors", () => {
    expect(isUserRefusal(new TypeError("x"))).toBe(false);
    expect(isUserRefusal(domError("NotSupportedError"))).toBe(false);
    expect(isUserRefusal(domError("AbortError"))).toBe(false);
    expect(isUserRefusal(null)).toBe(false);
    expect(isUserRefusal("NotAllowedError")).toBe(false);
  });
});
