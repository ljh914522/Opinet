# Opinet 경로별 최저가(휘발유) 조회

출발지/도착지를 입력하면:
- 경로 지도 표시
- 경로 주변/출발지20km/도착지20km 주유소 표시
- 리스트 클릭 시 지도 위치 강조
- 즐겨찾기(집/사무실/공장/숙소) 주소 저장 및 적용
- 선택 경유지 반영

추가 기능:
- 고속도로 경로로 판정되면 휴게소 주유소 우선
- 상단 전국 최저가 참조 표시
- PostgreSQL 설정 시 검색 결과 자동 저장

## 1) 준비

1. Opinet API 키 발급
2. Node.js 18+
3. (선택) PostgreSQL

## 2) .env 설정

`.env.example` 참고:

```dotenv
OPINET_API_KEY=your_key_1
OPINET_API_KEYS=your_key_2
```

## 3) 설치

```bash
npm install
```

## 4) 실행

```bash
npm start
```

- UI: `http://localhost:3000`
- 헬스체크: `http://localhost:3000/api/health`

## 5) PostgreSQL (선택)

앱 시작 시 `sql/postgres_schema.sql` 기반으로 자동 생성 시도.
