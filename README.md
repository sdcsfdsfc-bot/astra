# Astra · 필기실

손필기 원본과 풀이 보드를 나란히 보고, 과목별로 노트를 편집하는 웹사이트입니다. 같은 Cloudflare Access 계정으로 로그인하면 PC와 iPad에서 노트와 첨부를 이어서 볼 수 있습니다.

- 화면과 문구는 `web/index.html`, `web/style.css`, `web/app.js`에서 수정합니다.
- 서버 동작은 `worker/index.js`에서 수정합니다.
- GitHub Actions는 빌드를 검사합니다. 배포는 Cloudflare Workers Builds에서 GitHub의 `main`에 연결합니다.

## Cloudflare와 GitHub 연결

1. Cloudflare **Workers & Pages → Create application → GitHub**에서 `sdcsfdsfc-bot/astra`를 선택합니다.
2. 아래 설정으로 Worker를 연결합니다.

   | 설정 | 값 |
   | --- | --- |
   | Worker 이름 | `astra` |
   | 프로덕션 브랜치 | `main` |
   | 빌드 명령 | `npm run build && npm run validate` |
   | 배포 명령 | `npm run deploy` |

3. Cloudflare에서 이 빌드에 사용할 API 토큰을 선택합니다. 토큰에는 해당 계정의 Workers 배포, D1 읽기·변경, R2 생성 권한이 필요합니다. R2는 계정에서 활성화합니다. 배포 명령이 `astra-notes` D1 데이터베이스를 이름으로 찾아 쓰거나, 처음에 만들고 마이그레이션합니다. `astra-originals` 버킷은 Wrangler가 연결합니다.
4. Worker의 **Access**를 켜고 본인 계정만 허용합니다. Worker는 Access가 인증한 사용자별로 노트와 첨부를 구분합니다. 앱에서 별도 이메일을 설정할 필요가 없습니다.

연결 이후 `main`에 커밋하거나 PR을 병합하면 Cloudflare가 다시 배포합니다. 배포용 계정 ID, 토큰, 이메일 또는 D1 ID를 GitHub Secrets나 Variables에 입력할 필요가 없습니다. 기존 Cloudflare Worker를 연결한다면 **Settings → Builds**에서 같은 값을 지정합니다.

원클릭 AI 전사를 사용할 경우에만 Worker 런타임 **Secret**에 `OPENAI_API_KEY`를 등록합니다. 기존 ChatGPT Sites의 노트와 첨부는 별도의 DB와 버킷에 있어 데이터 이전은 따로 진행합니다.

## 로컬 빌드 확인

```sh
npm run build
npm run validate
```

- [Cloudflare Workers와 GitHub 연결](https://developers.cloudflare.com/workers/ci-cd/builds/git-integration/)
- [Workers Builds 토큰 설정](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/#api-token)
- [Cloudflare Access로 Worker 보호](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)
