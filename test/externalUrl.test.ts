import { assert } from "chai";
import { normalizePublicHttpUrl } from "../src/modules/externalUrl";

describe("public external URL policy", function () {
  it("normalizes public HTTP URLs and safe relative links", function () {
    assert.equal(
      normalizePublicHttpUrl(
        " /article.pdf ",
        "https://publisher.example.org/a",
      ),
      "https://publisher.example.org/article.pdf",
    );
    assert.equal(
      normalizePublicHttpUrl("https://[2606:4700:4700::1111]/file.pdf"),
      "https://[2606:4700:4700::1111]/file.pdf",
    );
    assert.isNotNull(normalizePublicHttpUrl("https://openalex.org/W1"));
  });

  it("rejects credentials, local names, and non-HTTP schemes", function () {
    for (const value of [
      "https://user:password@example.org/file.pdf",
      "http://localhost/file.pdf",
      "http://api.localhost/file.pdf",
      "http://intranet/file.pdf",
      "file:///tmp/file.pdf",
      "javascript:alert(1)",
    ]) {
      assert.isNull(normalizePublicHttpUrl(value), value);
    }
  });

  it("rejects private, loopback, link-local, and reserved IPv4 targets", function () {
    for (const host of [
      "0.0.0.0",
      "10.0.0.1",
      "100.64.0.1",
      "127.0.0.1",
      "127.1",
      "169.254.169.254",
      "172.16.0.1",
      "192.168.1.1",
      "198.18.0.1",
      "224.0.0.1",
    ]) {
      assert.isNull(normalizePublicHttpUrl(`http://${host}/file.pdf`), host);
    }
  });

  it("rejects private and IPv4-mapped IPv6 targets", function () {
    for (const host of [
      "[::]",
      "[::1]",
      "[fc00::1]",
      "[fe80::1]",
      "[ff02::1]",
      "[2001:db8::1]",
      "[::ffff:127.0.0.1]",
      "[::ffff:192.168.1.1]",
    ]) {
      assert.isNull(normalizePublicHttpUrl(`http://${host}/file.pdf`), host);
    }
  });

  it("rejects relative links when the final response base is unsafe", function () {
    assert.isNull(normalizePublicHttpUrl("/file.pdf", "http://127.0.0.1/page"));
    assert.isNull(
      normalizePublicHttpUrl(
        "https://cdn.example.org/file.pdf",
        "http://localhost/redirect",
      ),
    );
  });
});
