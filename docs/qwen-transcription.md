# Qwen3-VL 손글씨·수식 인식

Astra는 연결된 Qwen3-VL에 한 쪽 이미지를 보내고 원본 좌표가 있는 글자와 LaTeX를 받습니다. 브라우저에서 먼저 찾은 그림은 원본 구역으로 보존합니다. 모델 연결에 실패한 쪽도 원본 배치를 열 수 있으며, 여러 쪽을 처리할 때 완료 메시지에서 모델 전사가 적용된 쪽 수를 확인할 수 있습니다.

## 내 PC에서 PDF로 먼저 확인하기

Node.js 22 이상과 [Ollama](https://ollama.com/download)를 설치합니다. Ollama를 실행하고 Astra 저장소에서 다음 명령을 실행합니다.

```sh
ollama pull qwen3-vl:4b-instruct
npm install
npm run build:vercel
node scripts/check-qwen-document.mjs /path/to/notes.pdf qwen-check --local-ollama
```

`--local-ollama`는 같은 PC의 Ollama에만 연결합니다. PDF 이름이나 결과를 Git에 올릴 필요가 없습니다. `--layout-only`를 사용하면 모델 없이 원본 위치를 확인할 수 있습니다.

- `page-001.jpg`는 전사에 사용한 원본 쪽 이미지입니다.
- `page-001.json`에는 원본에서 찾은 구역, 모델이 반환한 글자·수식과 좌표, 병합한 편집 초안이 들어 있습니다. 좌표는 왼쪽 위를 원점으로 한 0부터 1 사이의 비율입니다.
- `page-001.md`에는 원본과 비교하면서 고칠 수 있는 전사 초안이 들어 있습니다.
- `summary.json`의 `recognized`는 모델 응답을 파싱했다는 뜻입니다. 글자와 수식의 정확도는 원본과 대조해 확인합니다. `provider-failed`는 그 쪽에서 원본 배치를 사용한 경우입니다.

## Vercel 운영 사이트에 연결하기

모델을 실행할 서버에서 [vLLM의 Qwen3-VL 가이드](https://docs.vllm.ai/projects/recipes/en/stable/Qwen/Qwen3-VL.html)를 따라 이미지 입력을 지원하는 추론 서비스를 실행합니다. 아래 예시의 `ASTRA_QWEN_SERVER_TOKEN`에는 서버에서 생성한 인증 토큰을 설정합니다. HTTPS 프록시를 모델 서버 앞에 두고 `/v1/chat/completions` 요청을 전달합니다.

```sh
vllm serve Qwen/Qwen3-VL-4B-Instruct \
  --host 127.0.0.1 --port 8000 \
  --max-model-len 16384 \
  --api-key "$ASTRA_QWEN_SERVER_TOKEN"
```

Vercel의 **Astra → Settings → Environment Variables**에서 아래 항목을 Production 환경에 설정합니다.

| 이름 | 값 |
| --- | --- |
| `ASTRA_VISION_URL` | 모델 서버의 HTTPS 전체 경로. 예시 `https://vision.example.com/v1/chat/completions` |
| `ASTRA_VISION_MODEL` | `Qwen/Qwen3-VL-4B-Instruct` |
| `ASTRA_VISION_API_KEY` | 모델 서버의 인증 토큰 |
| `ASTRA_AI_USER_ID` | Supabase **Authentication → Users**에서 복사한 Astra 운영 계정 UID |

Vercel을 재배포한 뒤 위 UID의 계정으로 Astra에 로그인합니다. PDF 노트의 **문서 전사 → 전사하기**를 누르고 **AI 전사 적용**이 표시됐는지 확인합니다. **전사 옵션**에서 여러 쪽을 선택할 수 있습니다. `check-qwen-document.mjs`를 `--local-ollama` 없이 실행하면 현재 셸의 `ASTRA_VISION_URL`, `ASTRA_VISION_MODEL`, `ASTRA_VISION_API_KEY`로 같은 HTTPS 서비스에 요청할 수 있습니다. 이 과정에는 OpenAI API 키가 필요 없습니다.
