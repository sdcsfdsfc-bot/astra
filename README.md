# Astra · 필기실

손필기 원본과 풀이 보드를 나란히 보고, 과목별로 노트를 편집하는 웹사이트입니다.

- 화면과 문구는 `web/index.html`, `web/style.css`, `web/app.js`에서 수정합니다.
- 서버 동작은 `worker/index.js`에서 수정합니다.
- `main`에 변경을 올리면 GitHub Actions가 빌드하고, 아래 설정을 마친 경우 Cloudflare Worker를 배포합니다. PR에서는 빌드만 확인합니다.

## Cloudflare 자동 배포 연결

1. Cloudflare 계정에서 D1 데이터베이스 `astra-notes`와 R2 버킷 `astra-originals`를 준비합니다.
2. GitHub 저장소의 **Settings → Secrets and variables → Actions**에서 아래 값을 설정합니다.

   | 종류 | 이름 | 값 |
   | --- | --- | --- |
   | Secret | `CLOUDFLARE_ACCOUNT_ID` | Cloudflare 계정 ID |
   | Secret | `CLOUDFLARE_API_TOKEN` | 해당 계정의 Workers 배포와 D1 스키마 변경 권한을 가진 토큰 |
   | Secret | `PILGISIL_OWNER_EMAIL` | Cloudflare Access에 로그인할 소유자 이메일 |
   | Variable | `CLOUDFLARE_D1_DATABASE_ID` | `astra-notes` 데이터베이스 ID |

3. **Actions → Build and deploy Astra → Run workflow**에서 `main`으로 최초 실행합니다. 이 작업은 D1 마이그레이션을 적용한 뒤 Worker `astra`를 배포합니다.
4. Cloudflare의 Worker에서 **Access**를 켜고 소유자 이메일을 허용합니다. 이후 `main`에 커밋하거나 PR을 병합하면 자동으로 다시 배포됩니다.

GitHub Actions 값이 비어 있으면 빌드 확인은 실행되고, 배포 단계는 필요한 설정 이름을 로그에 표시한 뒤 건너뜁니다. Worker는 Cloudflare에서 인증된 소유자만 노트와 첨부에 접근하게 합니다. 소스 저장소 공개 여부와 노트 접근 권한은 별개입니다.

원클릭 AI 전사는 선택 기능입니다. 사용하려면 Worker의 런타임 **Secret**에 `OPENAI_API_KEY`를 등록합니다. 기존 ChatGPT Sites의 노트와 첨부는 별도의 DB와 버킷에 있어 데이터 이전이 따로 필요합니다.

## 로컬 빌드

```sh
npm run build
npm run validate
```

- [Cloudflare Workers 배포와 GitHub Actions](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/)
- [Cloudflare Access로 Worker 보호](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)
