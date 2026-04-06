# Opinet 경로별 최저가(휘발유) 조회

출발지/도착지를 입력하면:
- 경로 지도를 표시하고
- 경로 주변 최저가 주유소 리스트를 보여주며
- 리스트 클릭 시 지도에서 해당 주유소 위치를 강조합니다.

추가 기능:
- 고속도로 경로로 판정되면 휴게소 주유소만 표시
- 고속도로는 출발지→도착지 방향으로 갈 수 있는 편도 휴게소만 표시
- 상단에 전국 최저가(휘발유) 주유소/가격 참조 표시
- 출발지/도착지 각각 반경 20km 내 주유소 리스트 표시
- 출발지/도착지 입력칸 클릭 시 전국 주소 검색창(모달) 표시
- PostgreSQL 설정 시 검색 결과 자동 저장

## 1) 준비

1. Opinet에서 API 인증키 발급
2. Node.js 18+ 설치
3. (선택) PostgreSQL 설치

## 2) .env 설정

`.env.example`을 참고해 `.env` 작성:

```dotenv
OPINET_API_KEY=여기에_인증키

# 선택: PostgreSQL
PGHOST=localhost
PGPORT=5432
PGDATABASE=opinet
PGUSER=postgres
PGPASSWORD=postgres
PGSSL=false
```

## 3) 의존성 설치

```bash
npm install
```

## 4) PostgreSQL 스키마

앱 시작 시 자동 생성됩니다 (`sql/postgres_schema.sql`).

직접 적용하려면:

```bash
psql -h localhost -U postgres -d opinet -f sql/postgres_schema.sql
```

## 5) 실행

```powershell
node src/server.mjs
```
또는
```powershell
npm.cmd start
```

브라우저: http://localhost:3000

헬스체크:
- `/api/health` 에서 DB 활성화 여부 확인 (`db.enabled`).
