# Opinet 경로 기반 최저가 주유소 찾기

출발지/도착지를 기준으로 경로를 계산하고, 경로 주변/출발지 반경/도착지 반경 주유소의 휘발유 가격을 비교해 최저가 후보를 보여주는 웹 앱입니다.

## 주요 기능
- 출발지/도착지 주소 검색(전국)
- 경로 지도 표시(OSRM + Leaflet)
- 경로상 주유소 목록 + 지도 마커 연동
- 출발지 반경 20km / 도착지 반경 20km 주유소 목록
- 주유소를 `경유지`로 추가해 경로 재탐색
- 경로상 리스트 `5개 기본 + 더보기`
- 즐겨찾기 4종(집/사무실/공장/숙소) 저장/적용
- 고속도로 경로일 때 휴게소 주유소 우선 필터
- 전국 최저가(휘발유) 참조 표시
- PostgreSQL 저장(선택)

## 기술 스택
- Backend: Node.js (ESM), native `http`
- Frontend: Vanilla JS, Leaflet
- External APIs:
  - Opinet Open API (주유소/가격)
  - Nominatim (주소 검색)
  - OSRM (경로 계산)
- DB(선택): PostgreSQL (`pg`)

## 폴더 구조
```text
src/
  server.mjs                  # 웹 서버 + API 엔드포인트
  db.mjs                      # PostgreSQL 초기화/저장
  opinet_client.mjs           # Opinet API 클라이언트
  lib/
    env.mjs                   # .env 로더
    route_fuel_service.mjs    # 경로/주유소 핵심 로직
public/
  index.html                  # UI 마크업
  app.js                      # 화면 로직
  styles.css                  # 스타일
sql/
  postgres_schema.sql         # DB 스키마
config/
  routes.json                 # 샘플 경로 정의(참고용)
start.bat                     # Windows 실행 스크립트
```

## 사전 준비
1. Node.js 18+ 설치
2. Opinet API 키 발급
3. (선택) PostgreSQL 설치

## 설치
```bash
npm install
```

## 환경 변수 설정
`.env.example`를 복사해서 `.env`를 만든 뒤 값을 입력합니다.

### 필수
```dotenv
# 단일 키
OPINET_API_KEY=your_key_1

# 또는 다중 키
OPINET_API_KEYS=your_key_1,your_key_2

# 또는 번호형 키
OPINET_API_KEY_1=your_key_1
OPINET_API_KEY_2=your_key_2
```

### 포털 키만 쓰는 경우
아래 키도 경로 조회용 키로 자동 인식됩니다.
```dotenv
OPINET_PORTAL_1_API_KEY=your_key_1
OPINET_PORTAL_2_API_KEY=your_key_2
```

### 서버/요청 타임아웃 (혼잡 시간대 권장)
```dotenv
# 서버 측 경로 계산 + 주유소 탐색 최대 대기시간(ms)
ROUTE_TIMEOUT_MS=120000
```

참고: 프론트 요청 타임아웃은 코드 기본값 130초입니다.

### PostgreSQL (선택)
```dotenv
# 방법 1) 개별 항목
PGHOST=127.0.0.1
PGPORT=5432
PGDATABASE=opinet
PGUSER=postgres
PGPASSWORD=your_password
PGSSL=false

# 방법 2) 단일 DSN
# PG_DSN=postgresql://postgres:your_password@127.0.0.1:5432/opinet
```

## 실행
### 일반 실행
```bash
npm start
```

### Windows
```bat
start.bat
```

## 접속 주소
- UI: `http://localhost:3000`
- 헬스체크: `http://localhost:3000/api/health`

## 사용 방법
1. `출발지` 입력칸 클릭 -> 주소 검색 후 선택
2. `도착지` 입력칸 클릭 -> 주소 검색 후 선택
3. `검색` 클릭
4. 결과 확인
   - 지도 경로
   - 경로상 주유소
   - 출발지/도착지 반경 20km 주유소
5. 목록의 `경유지 추가`로 경유지를 선택하면 자동 재조회
6. 즐겨찾기 카드에서 주소 등록 후 출발지/도착지로 즉시 적용

## API 엔드포인트
### `GET /api/health`
서버와 DB 연결 상태를 반환합니다.

응답 예시:
```json
{
  "ok": true,
  "db": { "enabled": true }
}
```

### `GET /api/address-search?q=...`
주소 검색 결과 목록을 반환합니다.

### `GET /api/route-fuel`
경로 + 주유소 결과를 반환합니다.

쿼리 파라미터:
- `from` (필수): 출발지 텍스트
- `to` (필수): 도착지 텍스트
- `fromLat`, `fromLon` (선택): 출발지 좌표
- `toLat`, `toLon` (선택): 도착지 좌표
- `viaName`, `viaLat`, `viaLon` (반복 가능): 경유지들

예시:
```text
/api/route-fuel?from=경주역&to=군산시청
/api/route-fuel?from=경주역&to=군산시청&viaName=대전&viaLat=36.3504&viaLon=127.3845
```

## 고속도로/국도 동작 규칙
- 고속도로 경로로 판단되면: 휴게소 주유소 우선 탐색
- 고속도로에서 후보가 없으면: 진행 방향 기준 일반 주유소 fallback
- 일반 도로(국도/시내)는 양방향 후보 포함

## DB 저장 구조 (선택)
앱 시작 시 DB 설정이 있으면 스키마를 자동 적용합니다.
- `route_searches`: 검색 요청 헤더 정보
- `route_search_stations`: 검색 시점의 주유소 스냅샷

## 트러블슈팅
### 1) `OPINET_API_KEY... 설정되지 않았습니다`
- `.env`에 키가 비어 있지 않은지 확인
- `OPINET_API_KEY`, `OPINET_API_KEYS`, `OPINET_API_KEY_n`, `OPINET_PORTAL_n_API_KEY` 중 하나 이상 필요
- 서버 재시작 필요

### 2) `서버 처리 시간이 초과되었습니다`
- 혼잡 시간대에는 `ROUTE_TIMEOUT_MS`를 더 크게 설정(예: `150000`)
- 검색 구간을 짧게 나눠 시도

### 3) DB가 비활성(`db.enabled=false`)
- DB 미설정이면 정상 동작
- 저장이 필요하면 `PG*` 또는 `PG_DSN` 설정 확인

### 4) 지도/레이아웃이 이상함
- 브라우저 강력 새로고침 `Ctrl + F5`
- 캐시 삭제 후 재접속

## 개발 메모
- 서버는 기본 포트 `3000` 사용(`PORT` 환경변수로 변경 가능)
- 코드 주석은 함수/모듈 기준으로 정리되어 있어 유지보수 시 참고 가능
