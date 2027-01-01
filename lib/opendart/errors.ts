const STATUS_MESSAGES: Record<string, { ko: string; en: string }> = {
  "000": { ko: "정상", en: "Success" },
  "010": { ko: "등록되지 않은 키입니다", en: "Unregistered API key" },
  "011": { ko: "사용할 수 없는 키입니다", en: "Disabled API key" },
  "012": { ko: "접근할 수 없는 IP입니다", en: "IP address not allowed for this key" },
  "013": { ko: "조회된 데이터가 없습니다", en: "No data found" },
  // document.xml only. Two different causes share this code — an archive that
  // hasn't been generated yet, and one that never exists (some notice-type
  // filings) — and the API does not distinguish them. Age only ranks the
  // candidates: 20260810900582 returned 014 while its document was retrievable
  // from the DART viewer, so a 014 alone never establishes absence. The message
  // says so, rather than asserting a cause the response cannot support.
  "014": {
    ko: "파일이 존재하지 않습니다. 접수 당일~수일 내 건이면 원문이 아직 생성되지 않았을 수 있으니 시간을 두고 재시도하세요. 오래된 건이면 원문 부재 가능성이 있으나 API는 두 경우를 같은 코드로 반환하므로, 확정하려면 DART 뷰어에서 원문을 확인해야 합니다",
    en: "File does not exist. A recent filing may simply not be archived yet — retry later. For an older one the document may be genuinely absent, but the API returns 014 for both cases, so confirm in the DART viewer before concluding it is missing.",
  },
  "020": {
    ko: "요청 제한을 초과하였습니다",
    en: "Request limit exceeded. Please wait or use your own API key.",
  },
  "021": { ko: "조회 가능한 회사 개수를 초과하였습니다 (최대 100건)", en: "Too many companies in one request (max 100)" },
  "100": { ko: "필드의 부적절한 값입니다", en: "Invalid field value" },
  "101": { ko: "부적절한 접근입니다", en: "Invalid endpoint or access" },
  "800": {
    ko: "DART 시스템 점검으로 서비스가 중지 중입니다. 점검이 끝난 뒤 다시 시도하세요",
    en: "OpenDART is down for maintenance. Try again later.",
  },
  "900": {
    ko: "정의되지 않은 오류가 발생하였습니다",
    en: "Undefined error occurred",
  },
  "901": { ko: "개인정보 보유기간이 만료되어 사용할 수 없는 키입니다", en: "API key expired (account retention period)" },
};

export class OpenDartError extends Error {
  constructor(
    public statusCode: string,
    public endpoint: string,
    /** DART's own message — it names the missing field or bad URL, so keep it */
    public apiMessage?: string,
  ) {
    const msgs = STATUS_MESSAGES[statusCode];
    const text = msgs ? `${msgs.en} / ${msgs.ko}` : `Unknown status / 알 수 없는 오류 코드`;
    const detail = apiMessage && !["013", "014"].includes(statusCode) ? ` — DART: ${apiMessage}` : "";
    super(`[OpenDART ${statusCode}] ${text}${detail} (endpoint: ${endpoint})`);
    this.name = "OpenDartError";
  }
}

export class OpenDartNetworkError extends Error {
  constructor(
    public type: "timeout" | "network" | "http",
    public endpoint: string,
    public attempt: number,
    public maxAttempts: number,
    public httpStatus?: number,
  ) {
    const messages: Record<string, { ko: string; en: string }> = {
      timeout: {
        ko: `요청 시간 초과 (${attempt}/${maxAttempts}회 시도). OpenDART 서버 응답이 느립니다. 잠시 후 다시 시도해주세요.`,
        en: `Request timeout (attempt ${attempt}/${maxAttempts}). OpenDART server is slow. Please try again shortly.`,
      },
      network: {
        ko: `네트워크 연결 실패 (${attempt}/${maxAttempts}회 시도). OpenDART 서버에 연결할 수 없습니다.`,
        en: `Network connection failed (attempt ${attempt}/${maxAttempts}). Cannot reach OpenDART server.`,
      },
      http: {
        ko: `HTTP ${httpStatus || ""} 서버 오류 (${attempt}/${maxAttempts}회 시도).`,
        en: `HTTP ${httpStatus || ""} server error (attempt ${attempt}/${maxAttempts}).`,
      },
    };
    const msg = messages[type];
    super(`[OpenDART] ${msg.en} / ${msg.ko} (endpoint: ${endpoint})`);
    this.name = "OpenDartNetworkError";
  }
}

export function isNoData(status: string): boolean {
  return status === "013";
}

export function checkResponse(data: { status: string; message: string }, endpoint: string): void {
  if (data.status === "000" || data.status === "013") return;
  throw new OpenDartError(data.status, endpoint, data.message);
}

export function formatApiError(error: unknown): string {
  if (error instanceof OpenDartNetworkError) {
    if (error.type === "timeout") {
      return `${error.message}\n\n💡 OpenDART API 서버가 일시적으로 느린 상태입니다. 잠시 후 다시 시도해주세요.`;
    }
    if (error.type === "network") {
      return `${error.message}\n\n💡 인터넷 연결 또는 OpenDART 서버 상태를 확인해주세요. (https://opendart.fss.or.kr)`;
    }
    return error.message;
  }
  if (error instanceof OpenDartError) {
    return error.message;
  }
  if (error instanceof Error) {
    return `[OpenDART Error] ${error.message}`;
  }
  return "[OpenDART Error] An unexpected error occurred.";
}
