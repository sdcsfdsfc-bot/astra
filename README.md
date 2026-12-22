# Astra · 필기실

손필기 원본과 풀이 보드를 나란히 보고, 과목별로 노트를 편집하는 웹사이트입니다. 이메일 주소가 로그인 아이디입니다. PC와 iPad에서 같은 이메일로 로그인하면 노트와 첨부를 이어서 볼 수 있습니다.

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
4. 아래의 이메일 로그인 설정을 마치고, Astra 주소를 두 기기에서 엽니다.

연결 이후 `main`에 커밋하거나 PR을 병합하면 Cloudflare가 다시 배포합니다. 배포용 계정 ID, 토큰, 이메일 또는 D1 ID를 GitHub Secrets나 Variables에 입력할 필요가 없습니다. 기존 Cloudflare Worker를 연결한다면 **Settings → Builds**에서 같은 값을 지정합니다.

원클릭 AI 전사를 사용할 경우에만 Worker 런타임 **Secret**에 `OPENAI_API_KEY`를 등록합니다. 기존 ChatGPT Sites의 노트와 첨부는 별도의 DB와 버킷에 있어 데이터 이전은 따로 진행합니다.

## 이메일 로그인 설정

1. Cloudflare One의 **Integrations → Identity providers**에서 **One-time PIN**을 추가합니다.
2. **Workers & Pages → astra → Access**에서 **Protect this Worker behind Access**를 선택합니다. 범위는 **All traffic**으로 설정하고, **Allow** 정책의 **Emails**에 본인이 사용할 이메일 주소를 입력합니다.
3. Cloudflare One의 **Access controls → Applications**에서 Astra 앱을 열고, **Login methods**에서 **One-time PIN**을 허용합니다. 계정 이메일은 Cloudflare 대시보드에서만 설정합니다.
4. Astra 주소를 열고 이메일을 입력한 뒤 받은 코드로 로그인합니다. 로그인한 이메일과 **로그아웃** 버튼은 사이드바 아래에 있습니다. 로그인 세션이 끝났다면 새 탭에서 같은 이메일로 로그인하고 기존 탭으로 돌아와 편집 내용을 저장할 수 있습니다.

- [Cloudflare 이메일 일회용 코드 설정](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/)

## 로컬 빌드 확인

```sh
npm run build
npm run validate
```

- [Cloudflare Workers와 GitHub 연결](https://developers.cloudflare.com/workers/ci-cd/builds/git-integration/)
- [Workers Builds 토큰 설정](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/#api-token)
- [Cloudflare Access로 Worker 보호](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)
