# Astra · 필기실

손필기 원본과 풀이 보드를 나란히 보고, 과목별로 노트를 편집하는 웹사이트입니다. Vercel 배포에서는 PC와 iPad에서 같은 Google 계정으로 로그인하면 노트와 첨부를 이어서 볼 수 있습니다.

## 필기 정리와 공유

Vercel 배포의 사이드바에서 **과목 추가**를 눌러 노트가 없는 과목도 등록할 수 있습니다. 과목을 선택하고 **새 노트**를 누르면 해당 과목이 미리 입력됩니다. 추가한 과목은 같은 계정으로 로그인한 다른 기기에서도 보입니다.

1. 사진이나 PDF를 올린 뒤 **원본 연결**에서 텍스트, 수식, 그림 설명 블록을 추가합니다. 사진은 두 모서리를 눌러 구역을 정하고, PDF는 원본 쪽 번호를 지정합니다.
2. 블록은 각각 고치고 순서를 바꿀 수 있습니다. 검색창에서는 과목, 전사, 연결 블록의 제목과 내용을 찾을 수 있습니다. 읽기 탭에서는 전사 목차와 원본 연결 블록을 탐색합니다. 블록을 열었을 때 브라우저 주소를 북마크하면 다시 로그인한 뒤 해당 블록으로 돌아갈 수 있습니다.
3. 새 노트에서 강의 요약 또는 풀이 정리 형식을 고를 수 있습니다. AI를 연결했다면 **선택 구역 AI 초안**으로 사진의 지정 범위를 전사하고, 초안을 수정한 뒤 블록에 적용합니다.
4. Vercel 배포에서는 **공유 → 저장본 미리보기**에서 읽기 화면을 열고 인쇄할 수 있습니다. 읽기 링크를 만들면 공개하기로 선택한 버전이 저장되고, 이후 편집은 **공개본 갱신**을 눌렀을 때 반영됩니다. 선택한 경우에만 8MB 이하 원본 전체를 공개본에 복사합니다. 사진은 공개 페이지에서 볼 수 있고 PDF는 내려받아 해당 쪽을 확인할 수 있습니다.

해외 서비스와 실제 강의 사이트에서 참고한 패턴은 [강의 필기 사례와 설계 비교](docs/lecture-notes-research.md)에 정리했습니다.

## Supabase와 Vercel 설정

### 1. Supabase 프로젝트 만들기

1. [Supabase Dashboard](https://supabase.com/dashboard)에서 기존 계정으로 로그인하고 **New project**로 Astra 전용 프로젝트를 만듭니다.
2. **SQL Editor → New query**에서 [0001 노트와 파일](supabase/migrations/0001_astra.sql), [0002 읽기 링크](supabase/migrations/0002_astra_publications.sql), [0003 원본 연결](supabase/migrations/0003_astra_source_blocks.sql), [0004 과목 추가](supabase/migrations/0004_astra_subjects.sql)를 번호 순서대로 실행합니다. 이미 Astra를 사용 중인 프로젝트에서는 아직 적용하지 않은 파일부터 실행합니다. 0001~0003이 적용된 프로젝트는 0004를 실행하면 됩니다.

### 2. Vercel에서 GitHub 연결하기

1. [Vercel](https://vercel.com/new)에서 **Add New → Project → Import Git Repository**를 열고 `sdcsfdsfc-bot/astra`를 선택합니다. 목록에 없으면 GitHub 연결에서 Astra 저장소 접근을 허용합니다.
2. 루트는 저장소 최상단, Framework Preset은 **Other**를 선택합니다. `vercel.json`에 빌드 명령 `npm run build:vercel`과 출력 폴더 `dist/vercel`이 들어 있습니다.
3. **Environment Variables**에서 아래 값을 설정하고 **Deploy**합니다. Supabase의 프로젝트 연결 화면에서 프로젝트 URL과 Publishable key를 복사합니다. 기존 프로젝트에 값을 추가했다면 재배포합니다.

   | 이름 | 값 |
   | --- | --- |
   | `SUPABASE_URL` | `https://<project-ref>.supabase.co` |
   | `SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_`로 시작하는 프로젝트 키 |

4. 배포가 완료되면 **Project → Settings → Domains**에서 운영 주소를 확인합니다. 이후 GitHub `main` 변경 사항은 연결된 Vercel에서 자동 배포합니다.

### 3. Google 로그인 연결하기

1. [Google Auth Platform](https://console.cloud.google.com/auth/overview)에서 프로젝트를 선택하거나 새로 만듭니다. **Get started**를 눌러 앱 이름 `Astra`, 지원 이메일, 연락처 이메일을 입력하고 **External**로 설정합니다.
2. **Data Access**에서 기본 로그인 범위인 `openid`, `userinfo.email`, `userinfo.profile`을 사용합니다.
3. **Clients → Create client → Web application**에서 아래 주소를 입력하고 **Create**를 누릅니다. Google로 돌아오는 주소는 Supabase **Authentication → Sign In / Providers → Google**에 표시된 **Callback URL**을 복사합니다.

   | Google 설정 | 값 |
   | --- | --- |
   | Authorized JavaScript origins | `https://<Astra 운영 도메인>` |
   | Authorized redirect URIs | `https://<project-ref>.supabase.co/auth/v1/callback` |

4. Supabase **Authentication → Sign In / Providers**에서 **Allow new users to sign up**과 **Google**을 켭니다. Google에서 발급한 **Client ID**와 **Client Secret**을 Google 제공자 설정에 붙여넣고 저장합니다. Google만 제공하려면 **Email**을 끕니다.
5. Supabase **Authentication → URL Configuration**을 열어 아래 값을 저장합니다. 두 주소는 실제 Vercel 운영 도메인으로 입력합니다.

   | Supabase 설정 | 값 |
   | --- | --- |
   | Site URL | `https://<Astra 운영 도메인>` |
   | Redirect URLs → Add URL | `https://<Astra 운영 도메인>/api/auth/google/callback` |

6. Google Auth Platform **Audience**에서 **Publish app**을 눌러 공개합니다. 처음 온 사용자는 Astra의 **Google로 계속하기**에서 Google 계정을 선택하면 가입과 로그인이 함께 진행됩니다.

[Google 제공자 설정](https://supabase.com/docs/guides/auth/social-sign-in/auth-google) · [Supabase 리디렉션 주소](https://supabase.com/docs/guides/auth/redirect-urls) · [Google 앱 공개 설정](https://support.google.com/cloud/answer/15549945)

### 4. 운영 사이트에서 확인하기

1. PC에서 운영 주소를 연 뒤 **Google로 계속하기**로 로그인하고 노트 하나를 저장합니다. Supabase **Authentication → Users**에 계정이 생성됐는지 확인합니다.
2. iPad의 브라우저에서 같은 운영 주소와 Google 계정으로 로그인해 노트와 첨부를 확인합니다. 다른 Google 계정으로는 본인 계정의 비공개 노트만 보입니다. 발행한 읽기 링크는 로그아웃한 브라우저에서도 열립니다.

운영자 계정에서 손글씨·수식을 전사하려면 [PaddleOCR-VL-1.8 모델 서버](docs/paddleocr-transcription.md) 또는 아래의 비전 모델을 연결하세요. `ASTRA_AI_USER_ID`에는 Supabase **Authentication → Users**에서 운영자 행의 UUID를 복사합니다. 일반 계정도 필기 원본을 올리고 노트를 편집할 수 있습니다.

기존 Cloudflare나 ChatGPT Sites에 저장한 노트와 첨부는 별도로 이전해야 합니다.

## Cloudflare 환경

이전 Cloudflare 배포 환경에서는 기존 Workers 빌드와 Access 로그인 설정을 사용할 수 있습니다.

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

### 필기 그림 정리

Vercel판에서 **원본 연결 → 그림 설명 추가**를 열고 PNG·JPG 등 사진 안의 구역을 지정합니다.

- **편집 가능한 선으로 정리**는 diagram2drawio의 도형·화살표 인식을 사용합니다. Excalidraw에서 선이나 화살표를 선택하고 **직선 / 화살표 꼭짓점 수정**을 열어 점을 옮깁니다.
- **이미지 그대로 넣기**는 구역을 잘라 그림으로 저장합니다. **윤곽을 선으로 바꾸기**는 VTracer의 윤곽을 편집 가능한 여러 선으로 가져옵니다.
- **그래프 좌표 가져오기**에서 원본 구역을 내려받고 WebPlotDigitizer를 엽니다. 2D X–Y 축을 보정한 뒤 CSV로 내보내고 Astra에 다시 넣습니다. 한 데이터 세트에서 최대 600점을 가져옵니다.
- **노트에 넣기**는 로그인한 계정의 노트에 결과를 저장합니다. 편집 장면이나 사진은 다시 열 수 있으며 **JPG 저장**으로 별도 파일을 내려받을 수 있습니다.

변환에 별도 AI API 키는 필요하지 않습니다. Python 변환 API는 기존 Supabase 로그인 세션을 사용합니다. 그림은 비공개 편집 노트와 읽기 탭에 저장되며 기존 공개 스냅샷에는 포함되지 않습니다.

### 빌드 명령

```sh
npm run build
npm run validate
```

## PDF와 사진 전사

원본을 올린 노트에서 **문서 전사 → 전사하기**를 누릅니다. 기본 대상은 현재 쪽입니다. **전사 옵션**에서 문서 전체, 쪽 범위 또는 선택한 구역으로 바꿀 수 있습니다. 여러 쪽을 전사할 때 이미 편집한 쪽은 그대로 유지합니다.

인쇄 글자 OCR과 좌표가 있는 PAGE XML은 원본과 전사 초안의 줄을 연결합니다. 원본의 줄을 눌러 해당 문장을 선택하거나, 초안에서 연결된 문장을 눌러 원본을 강조할 수 있습니다.

기본 전사는 PDF 텍스트, 펜 주석 및 감지한 그림에 원본 좌표를 붙입니다. 비전 모델이 연결된 계정에서는 글과 수식도 위치별로 인식합니다. **AI 전사 적용**, **원본 배치만**, **AI 전사 실패**로 결과를 구분합니다. AI 요청이 실패한 쪽은 기존 초안을 유지합니다. 판독 대기 블록에는 직접 글이나 LaTeX를 입력하거나, **전사 옵션**에서 **선택 블록**을 골라 **전사하기**를 누를 수 있습니다. 그림의 **편집 가능한 선으로**를 선택하면 Excalidraw에서 꼭짓점을 수정할 수 있습니다.

[PaddleOCR-VL-1.8을 연결하면](docs/paddleocr-transcription.md) 같은 **전사하기** 버튼으로 글·수식을 원래 위치에 표시하고 노트에 자동 저장합니다. 수식은 편집 가능한 LaTeX로 열고, 표·차트·그림은 해당 원본 구역으로 표시합니다. 문서 전체를 선택한 경우 인식에 성공한 쪽마다 저장하며, 완료 상태에 **PaddleOCR 전사 적용**이 표시됩니다.

그림 감지는 색과 함께 긴 직선의 연속성과 연결 각도를 봅니다. 예를 들어 흑백 삼각형, 눈금이 연결된 수직선, 화살촉이 붙은 긴 손그림 화살표를 그림으로 분리합니다. PDF에 글자로 기록된 구역은 이 검사에서 제외하고, 분수선이나 밑줄처럼 단독 직선인 펜 획은 판독 대기에 남깁니다.

초안에서 블록을 선택하고 끌어 옮기거나 **위치와 크기 (%)**를 조정합니다. **순서 앞으로/뒤로**는 Markdown 내보내기 순서를 정합니다. **이 쪽 저장**으로 블록 위치와 수정 내용을 해당 첨부 PDF에 연결해 저장합니다. 8MB보다 큰 PDF는 브라우저에서 이미지 화질을 낮추지 않고 압축을 시도하며, 압축 후 8MB 이하인 파일을 저장합니다.

| 도구 | 입력과 결과 |
| --- | --- |
| PDF 텍스트 읽기 | PDF 안에 저장된 텍스트를 브라우저에서 가져옵니다. 스캔만 있는 쪽에는 텍스트 층이 없을 수 있습니다. |
| 인쇄 글자 OCR | Tesseract.js가 브라우저에서 한글과 영어 인쇄 글자를 읽습니다. |
| AI 글·수식만 | 활성화된 영상 모델에 선택한 쪽 또는 구역의 이미지 한 장을 보내고, 검토할 Markdown과 LaTeX를 받습니다. |
| PAGE XML 가져오기 | eScriptorium이 전사한 쪽을 PAGE XML로 내보낸 뒤 현재 쪽에 가져옵니다. |

**이 쪽 저장**은 페이지에 연결된 전사 블록을 만들고, 같은 쪽을 다시 저장하면 기존 내용을 갱신합니다. **문서 Markdown 저장**으로 현재 검토 중인 초안과 저장한 쪽을 함께 받을 수 있습니다.

새 데이터베이스 설정은 필요하지 않습니다. 기존 OpenAI 전사 연동은 `OPENAI_API_KEY`와 `ASTRA_AI_USER_ID`를 사용합니다. 운영자가 vLLM에서 실행하는 Qwen 같은 OpenAI 호환 비전 모델을 연결할 때는 Vercel에 아래 값을 설정합니다.

| 환경 변수 | 값 |
| --- | --- |
| `ASTRA_VISION_URL` | HTTPS 추론 서버의 `/v1/chat/completions` 전체 주소 |
| `ASTRA_VISION_MODEL` | 서버에 등록된 이미지 입력 지원 모델 이름 |
| `ASTRA_VISION_API_KEY` | 추론 서버용 인증 키 |
| `ASTRA_AI_USER_ID` | AI 전사를 사용할 Supabase 계정의 사용자 ID |

[Qwen3-VL 실행과 PDF 검증](docs/qwen-transcription.md)에서 OpenAI 키 없이 모델을 연결하는 방법과 원본 이미지, 모델 응답, 최종 전사 블록을 비교하는 명령을 확인할 수 있습니다.

- [Cloudflare Workers와 GitHub 연결](https://developers.cloudflare.com/workers/ci-cd/builds/git-integration/)
- [Workers Builds 토큰 설정](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/#api-token)
- [Cloudflare Access로 Worker 보호](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)
