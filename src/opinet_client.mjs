/**
 * File: src/opinet_client.mjs
 * Purpose: Project core logic with inline documentation.
 */

export class OpinetClient {
  static BASE_URL = "https://www.opinet.co.kr/api";

  constructor(apiKey, timeoutMs = 15000) {
    if (!apiKey) {
      throw new Error("apiKey is required");
    }
    this.apiKey = apiKey;
    this.timeoutMs = timeoutMs;
  }

  async #request(path, params = {}) {
    const searchParams = new URLSearchParams({
      code: this.apiKey,
      out: "json",
      ...Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== null)),
    });

    const url = `${OpinetClient.BASE_URL}/${path}?${searchParams.toString()}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${res.statusText}`);
      }

      const payload = await res.json();
      const result = payload?.RESULT;
      if (result && typeof result === "object") {
        const code = String(result.CODE ?? "");
        if (code && code !== "000") {
          throw new Error(`Opinet API error ${code}: ${result.MSG ?? "Unknown error"}`);
        }
      }
      return payload;
    } finally {
      clearTimeout(timer);
    }
  }

  #extractOilList(payload) {
    const data = payload?.RESULT?.OIL;
    if (Array.isArray(data)) return data;
    if (data && typeof data === "object") return [data];
    return [];
  }

  async aroundAll({ x, y, radiusM = 3000, prodcd = "B027", sort = 1 }) {
    const params = { x, y, radius: radiusM, sort };
    if (prodcd) params.prodcd = prodcd;

    const payload = await this.#request("aroundAll.do", params);
    return this.#extractOilList(payload);
  }

  async detailById(stationId) {
    const payload = await this.#request("detailById.do", { id: stationId });
    return payload?.RESULT?.OIL ?? {};
  }

  async nationwideLowest({ prodcd = "B027", count = 20 } = {}) {
    const candidates = [
      { path: "lowTop10.do", params: { prodcd, cnt: count } },
      { path: "lowTop10.do", params: { prodcd } },
      { path: "lowTop20.do", params: { prodcd, cnt: count } },
      { path: "lowTop20.do", params: { prodcd } },
    ];

    for (const c of candidates) {
      try {
        const payload = await this.#request(c.path, c.params);
        const rows = this.#extractOilList(payload);
        if (rows.length) return rows;
      } catch {
        // try next candidate
      }
    }
    return [];
  }
}

