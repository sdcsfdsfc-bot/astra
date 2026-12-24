# PaddleOCR-VL-1.8로 문서 전사

Astra는 전사할 PDF 페이지를 이미지 한 장으로 만들어 PaddleX의 `/layout-parsing`으로 보냅니다. **PP-DocLayoutV4**가 영역을 잡고 **PaddleOCR-VL-1.8**이 글과 수식을 읽습니다. Astra에서 글과 LaTeX를 편집할 수 있고, 표·그래프·그림은 원본 이미지의 해당 구역으로 열립니다. **문서 전사 → 전사하기**에서 페이지 전사와 저장이 끝나면 **PaddleOCR 전사 적용**이 표시됩니다. 저장 요청에 실패하면 결과를 화면에 남기고 **이 쪽 저장**으로 다시 저장할 수 있습니다.

## 1. 모델 서버 시작

PC 또는 관리 중인 서버에서 [PaddleOCR 3.8 설치와 서비스 실행 방법](https://www.paddleocr.ai/main/en/version3.x/pipeline_usage/PaddleOCR-VL.html)을 따라 PaddlePaddle과 PaddleOCR 3.8을 설치합니다. Windows에서 공식 Linux GPU 컨테이너를 사용할 경우 WSL2의 Linux 환경에 GPU와 Docker 접근을 설정합니다. 한 페이지를 먼저 실행하는 데는 PaddleOCR 문서의 수동 실행 방식을 쓸 수 있습니다.

```sh
paddlex --install serving
paddlex --serve --pipeline PaddleOCR-VL-1.8 --host 127.0.0.1 --port 8080
```

첫 실행 때 모델 파일을 내려받습니다. 지원되는 NVIDIA GPU가 있으면 GPU용 PaddlePaddle 환경에서 `--device gpu:0`를 지정해 실행하세요. Astra는 PaddleOCR 응답을 쪽당 최대 240초 기다립니다. CPU에서 한 쪽이 이보다 오래 걸리면 아래의 로컬 PDF 검사에서 처리 시간을 확인하세요.

## 2. Vercel 사이트에 연결

모델 서버 앞에 HTTPS 프록시를 둡니다. 다음은 모델 서버와 같은 호스트에서 실행하는 Caddy 설정 예시입니다. `ocr.example.com`을 서버에 연결된 도메인으로 바꾸고, Caddy 프로세스에 `PADDLE_OCR_TOKEN` 환경 변수를 넣습니다. 운영 사이트에서 쓰는 임의의 긴 토큰입니다.

```caddyfile
ocr.example.com {
	@astra {
		method POST
		path /layout-parsing
		header Authorization "Bearer {$PADDLE_OCR_TOKEN}"
	}
	handle @astra {
		reverse_proxy 127.0.0.1:8080
	}
	handle {
		respond 401
	}
}
```

Vercel의 **Astra → Settings → Environment Variables**에서 Production에 아래 값을 넣고 재배포합니다.

| 이름 | 값 |
| --- | --- |
| `ASTRA_PADDLE_OCR_URL` | HTTPS 프록시의 전체 주소. 예시 `https://ocr.example.com/layout-parsing` |
| `ASTRA_PADDLE_OCR_API_KEY` | 프록시에 넣은 `PADDLE_OCR_TOKEN`과 같은 토큰 |
| `ASTRA_AI_USER_ID` | 기존 운영자 계정 UID. Supabase **Authentication → Users**에서 확인 |

PaddleOCR 연결에는 AI Gateway 크레딧과 OpenAI 키가 필요하지 않습니다. `ASTRA_PADDLE_OCR_URL`이 설정되면 해당 서버가 전사를 처리합니다. 모델 요청에 실패하면 편집 중인 초안을 유지하고 전사 화면에 실패 원인을 표시합니다. 접속 주소는 Vercel에서 접근할 수 있어야 하므로 운영 사이트에서 사용할 때는 PC의 루프백 주소를 HTTPS 프록시 뒤에 연결합니다.

## 3. 로컬 PDF로 실제 전사 확인

모델 서버와 같은 PC에서 아래 명령을 실행합니다. PDF와 결과 파일은 그 PC에 보관됩니다.

```sh
npm install
npm run build:vercel
node scripts/check-qwen-document.mjs /path/to/notes.pdf paddle-check --local-paddle-ocr
```

`summary.json`에서 페이지별 전사 성공 여부를 확인합니다. 각 페이지의 `.jpg`는 모델에 보낸 이미지이며, `.json`에서 모델이 인식한 좌표와 Astra가 합친 결과를 확인할 수 있습니다. `.md`를 열어 글과 수식을 원본과 비교하세요. 자체 HTTPS 서버를 원격으로 확인하려면 같은 두 `ASTRA_PADDLE_OCR_*` 환경 변수를 셸에 설정하고 `--paddle-ocr`를 사용합니다.
