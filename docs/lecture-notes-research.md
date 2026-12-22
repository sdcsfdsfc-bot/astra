# 강의 필기 정리 기능 조사

Astra가 다루는 것은 필기를 받아 적는 순간과 그 필기를 다시 쓰는 순간 사이의 작업이다. 종이나 iPad의 필기에는 화살표, 두 열로 나뉜 식, 여백 메모처럼 글자 순서만으로 알아내기 어려운 정보가 있다. 학기 중에 빠르게 쓴 자료를 되찾을 때는 읽고 검색할 수 있는 정리본도 필요하다. 그래서 원본은 위치를 보존하고, 정리본은 원본의 쪽이나 위치로 돌아갈 수 있는 블록으로 관리하는 방식을 택했다. 저자는 블록 하나씩 고치고 읽는 순서를 정한다. 독자는 저자가 공개한 시점의 정리본을 본다.

## 해외 서비스와 실제 강의 사이트

| 사례 | 확인한 작업 흐름 | Astra에 가져온 판단 | 근거 |
| --- | --- | --- | --- |
| MIT OpenCourseWare | 미분방정식 강의는 주제와 회차별로 강의 노트와 시각화 자료를 연결한다. 미분해석 강의에서는 학생들이 교수의 손필기를 바탕으로 TeX 노트를 만들었다. 고급미적분 강좌에는 손필기 PDF도 있다. | 같은 강의 내용을 원본과 읽기 쉬운 정리본으로 제공할 수 있다. 강의 제목과 본문을 검색하면 회차를 기억하지 못해도 자료를 되찾을 수 있다. | [18.03 강의 목록](https://ocw.mit.edu/courses/18-03-differential-equations-spring-2010/pages/lecture-notes/) · [18.156 강의 노트](https://ocw.mit.edu/courses/18-156-differential-analysis-spring-2004/pages/lecture-notes/) · [18.075 손필기](https://ocw.mit.edu/courses/18-075-advanced-calculus-for-engineers-fall-2004/resources/lecture1/) |
| University of Waterloo Math 135 | 같은 강의 제목 아래 조판본과 손필기본을 나란히 연결한다. 11강에는 손필기에 있던 부등식 오류가 조판본에서 수정되었다는 정정도 달려 있다. | 원본과 교정한 설명을 서로 연결한다. 제목의 강의 번호가 자연스럽게 정렬되고, 나중에 보고 싶은 풀이 블록으로 바로 돌아갈 수 있어야 한다. | [Math 135 강의 노트와 11강 정정](https://cs.uwaterloo.ca/~cbruni/Math135Resources/courseNotes.php) |
| Gilles Castel | 수학 강의를 LaTeX로 기록한 실제 예제와 입력 단축어를 공개했다. 분수, 수식 환경, 미분 같은 형식을 반복 입력할 때 입력량을 줄였다. | 수식은 조판 결과와 편집할 원문이 모두 필요하다. 자주 쓰는 수식 형식은 누르면 들어가게 하고 그 안의 변수와 기호를 바꿀 수 있게 한다. | [LaTeX 강의 필기 작업 흐름](https://castel.dev/post/lecture-notes-1/) |
| Goodnotes | 올가미로 필요한 필기만 골라 텍스트나 수식으로 변환한다. 변환한 수식은 행 단위로 편집할 수 있다. 가져온 스캔 PDF의 검색은 기존 OCR 층 유무에 좌우된다. | 한 부호를 고치기 위해 페이지 전체를 다시 만들 필요가 없도록 원본 영역과 편집 블록을 연결한다. 가져온 문서의 검색 범위는 실제로 작성하거나 변환한 텍스트에 맞춰 안내한다. | [수식 변환과 편집](https://support.goodnotes.com/hc/en-us/articles/7443597657231-Convert-your-Handwritten-Math-to-Rendered-Math) · [검색 대상](https://support.goodnotes.com/hc/en-us/articles/7353743594127-How-to-Search-Your-Notes) |
| MyScript Notes · Adobe Acrobat | MyScript는 문서에서 변환 내용을 미리 보여주고 선택한 대상을 텍스트, 수학, 도형 등으로 해석한다. Acrobat은 스캔의 판독 의심 부분에 원래 이미지와 인식한 글을 띄운다. | 변환 결과를 적용하기 전에 저자가 확인할 수 있어야 한다. 종이 사진과 앱에서 직접 기록한 펜 획은 입력 정보가 다르므로 둘 다 동일한 정확도로 읽힌다고 가정하기 어렵다. | [MyScript 변환](https://help.myscript.com/notes/edit-content/convert/) · [MyScript 입력 범위](https://help.myscript.com/notes/faq/) · [Acrobat OCR 교정](https://helpx.adobe.com/acrobat/desktop/create-documents/scan-documents-to-pdfs/fix-scanned-text.html) |
| LiquidText · Zotero | LiquidText는 원문 옆 작업 공간에서 발췌를 정리하고 다시 원문으로 돌아갈 수 있다. Zotero는 PDF 주석을 노트에 넣을 때 해당 쪽 링크를 붙인다. | 사진에서는 사각형 위치를, PDF에서는 해당 쪽을 연결한다. 쓰는 내용과 읽었던 위치를 함께 저장하면 복습 중에도 출처를 다시 확인하기 쉽다. | [LiquidText 작업 공간](https://www.liquidtext.net/features) · [Zotero PDF 읽기와 노트](https://www.zotero.org/support/pdf_reader) |
| tldraw · Allume(구 Muse) | tldraw는 화면 좌표와 보드 좌표를 구분하며 쪽마다 확대·이동 위치를 관리한다. Allume에서는 펜, 카드, PDF와 링크를 함께 배치하고 보드 안에 보드를 넣는다. | 공간 관계는 유용하다. 다만 빠른 복습에는 편집할 개체와 현재 참조 중인 원본 위치를 바로 찾는 작업이 우선이다. 원본 영역은 창 크기에 따라 달라지는 화면 픽셀과 별도로 저장한다. | [tldraw 좌표와 확대](https://tldraw.dev/sdk-features/camera) · [Allume](https://allume.com/) |
| GitBook · Obsidian Publish · Excalidraw+ | GitBook에서는 작성 중인 변경과 게시된 내용을 구분한다. Obsidian에서는 게시하거나 갱신할 노트를 선택한다. Excalidraw+는 수정 권한 없이 브라우저에서 보는 링크를 제공한다. | 편집할 때의 자동 저장과 공유본에 반영할 때의 동작을 구분한다. 링크를 받은 사람에게는 편집 화면보다 읽기에 필요한 본문과 실제 공개하기로 한 자료를 보여준다. | [GitBook 검토와 게시](https://gitbook.com/docs/guides/editing-and-publishing-documentation/how-to-collaborate-on-change-requests) · [Obsidian 게시와 회수](https://obsidian.md/help/publish/publish) · [Excalidraw+ 읽기 링크](https://plus.excalidraw.com/docs/api/scenes/sceneId-readonly-links-post) |
| Mathpix · Quarto | Mathpix는 OCR 결과와 영역 좌표를 함께 반환한다. Quarto는 웹에 올린 기술 문서에서 수식을 렌더링하고 정리된 본문을 검색할 수 있게 한다. | 원본에서 보는 위치와 읽기 화면에서의 순서를 각각 다룬다. 수식과 본문의 실제 글자를 저장해야 찾기와 편집을 이어갈 수 있다. | [Mathpix 영역 정보](https://docs.mathpix.com/reference/post-v3-text) · [Quarto 수식](https://quarto.org/docs/output-formats/html-basics) · [Quarto 검색](https://quarto.org/docs/websites/website-search.html) |

## 실제 사용 상황별 판단

1. **종이에 쓴 사진**. 예제 풀이가 두 열이고 여백에 정정 표시가 있는 사진을 생각한다. 첫 식을 영역으로 지정하고 그 식의 부호만 고친다. 원본과 다른 블록이 유지되어야 하며 화면을 좁혀도 선택 영역은 같은 식을 가리켜야 한다. 정정 표시나 화살표는 원본에서 확인하고, 정리본에는 저자가 중요한 뜻을 직접 한 줄로 남길 수 있다. 검증에서는 한 부분을 얼마나 정확하고 빠르게 고칠 수 있는지 본다.
2. **iPad 필기**. 종이에 쓰듯 놓은 글·수식·그림의 배치는 iPad에서 내보낸 원본으로 확인한다. iPad에서 해당 줄을 골라 정리하고 PC에서 다시 열어 이어서 고치는 상황을 우선한다. PDF나 이미지가 전달한 정적인 모양과 사용자가 나중에 붙인 설명을 따로 다루면 설명을 고쳐도 원래의 풀이 흐름을 확인할 수 있다. 터치로 영역을 고른 뒤에도 화면을 스크롤하거나 다른 블록으로 옮겨갈 수 있어야 한다.
3. **여러 쪽 PDF**. 5쪽에서 정의를 읽고 17쪽에서 그 정의를 사용한 예제를 표시하는 사례를 생각한다. 각 블록의 제목과 내용을 검색한 뒤 해당 PDF 쪽을 열 수 있어야 한다. 브라우저의 PDF 열기는 기기마다 다를 수 있어 다운로드도 함께 제공하는 것이 유용하다. 이미지의 사각형과 PDF 쪽은 서로 다른 수준의 연결이다. PDF에서는 참조 쪽으로 돌아가는 작업을 첫 범위로 잡았다. [Zotero 원문 열기](https://www.zotero.org/support/pdf_reader) · [PDF.js의 좌표와 회전](https://github.com/mozilla/pdf.js/blob/master/docs/contents/examples/index.md)
4. **한국어·영어·수식의 혼용**. 한글 설명 옆에 영문 용어와 위첨자, 아래첨자, 분수가 섞인 필기를 검토한다. 이 경우에는 원래 풀이의 줄과 부호를 보존하는 정확도가 중요하다. 수식을 별도의 편집 가능한 형태로 보관하고 분수나 제곱근처럼 자주 쓰는 입력을 단축한다. 그림의 의미는 사람이 확인한 문장으로 보완할 수 있다. 인식이 흐린 부분은 원본을 보고 확인할 대상으로 남긴다. [MyScript 지원 언어](https://help.myscript.com/notes/overview/available-languages/) · [MathLive 터치 수식 입력](https://mathlive.io/mathfield/virtual-keyboard/)
5. **나만의 복습과 다수에게 공개**. 한 노트에 개인 메모와 다른 사람이 읽어도 되는 풀이가 섞일 수 있다. 작성 영역의 기본 상태는 비공개다. 저장본 미리보기에서 읽는 화면을 확인한 뒤 게시할 때 읽기 전용 사본을 만든다. 저자가 원본 포함을 선택한 경우에 한해 최대 8 MB의 원본 파일 사본을 함께 둔다. 원본을 포함한 PDF는 독자가 다운로드할 수 있다. MIT 6.006의 여러 손필기 자료는 3 MB를 넘어, 공개 원본 다운로드는 읽기 화면의 본문과 분리하고 스트리밍으로 보낸다. 이후 노트나 첨부를 바꿔도 게시 시점의 자료를 읽을 수 있다. [MIT 6.006 강의 노트](https://ocw.mit.edu/courses/6-006-introduction-to-algorithms-fall-2011/pages/lecture-notes/) · [Vercel 응답 크기](https://vercel.com/docs/functions/limitations#request-body-size)
6. **모바일로 읽기와 접근성**. 독자는 가로가 좁은 화면에서 글과 식을 위에서 아래로 읽고 필요한 곳에서만 원본을 확인한다. 두 열이나 화살표 때문에 왼쪽 위부터 훑는 순서가 실제 설명 순서와 다를 수 있다. 읽기 화면은 저자가 정한 블록 순서를 쓰고, 수식·문장은 실제 텍스트로 표현한다. 그림의 제목과 설명도 입력할 수 있게 하면 그림이 담은 관계를 이해하기 쉽다. 자동 OCR이나 파일에서 텍스트를 얻은 뒤에도 읽기 순서를 확인한다. [W3C PDF 읽기 순서](https://www.w3.org/WAI/WCAG22/Techniques/pdf/PDF3.html) · [W3C 복잡한 그림의 설명](https://www.w3.org/WAI/tutorials/images/complex/)

## 우선순위

가장 먼저 원본과 연결된 독립 블록을 만든다. 원본 사진에서는 상대 위치로 영역을 저장하고 PDF에서는 쪽 번호로 위치를 남긴다. 블록의 제목, 글, 수식, 그림 설명과 읽기 순서는 저자가 고친다. 강의 제목과 작성한 블록의 제목·내용은 찾을 수 있게 한다. 수식 편집에서는 반복하는 형식을 한 번에 입력할 수 있도록 하고 결과와 입력 원문을 함께 확인한다. 이렇게 하면 AI 처리 결과가 없어도 강의 자료에 설명을 붙이고 공유할 수 있다.

공개본에는 그 시점의 읽을 자료만 보관한다. 작성 중 저장과 공개본 갱신 사이에 저자의 명시적 단계를 둔다. 원본을 포함시키는 경우 저자가 공유할 자료와 범위를 먼저 확인한다. 공개 링크를 모바일로 열었을 때 읽기 순서와 수식이 자연스러운지, PDF를 함께 공개했다면 다운로드가 가능한지 확인한다.

무한 캔버스 편집 도구를 늘리는 일은 현재의 핵심 흐름보다 뒤에 둔다. 사용자가 먼저 필요로 하는 조작은 주석의 위치를 찾고, 수식이나 설명 한 곳을 고치고, 그 결과를 검토하는 것이다. 영역마다 검사 없이 자동 OCR 결과를 적용하는 기능도 보류한다. 혼합 언어와 수식을 실제 필기로 검증해 영역 선택과 교정에 드는 수고, 빠진 식이나 바뀐 기호, 원본으로 돌아가기 쉬운지를 비교한 뒤 변환 자동화 범위를 정하는 편이 합리적이다.

## 평가 기준과 적용 경계

| 점검 질문 | 구현에서 확인하는 기준 |
| --- | --- |
| 1. 두 열이나 여백의 식도 남는가 | 원본 사진을 보관하고 블록의 사각형을 사진의 상대 좌표로 저장한다. 좁은 화면에서 위치를 다시 연다. |
| 2. PDF의 어느 쪽에서 나온 설명인지 찾는가 | 블록에서 쪽 번호를 보이고 작성 화면에서 그 쪽을 열어 본다. 공개 PDF는 원본 전체를 내려받아 쪽수를 확인한다. |
| 3. 틀린 수식 한 곳만 고칠 수 있는가 | 원본 파일이나 다른 블록을 다시 만들지 않고 LaTeX와 글을 편집한다. 흔한 수식 형식을 버튼으로 입력하고 결과를 미리 본다. |
| 4. 정리한 글의 읽기 순서를 바꿀 수 있는가 | 좌표와 별도로 앞·뒤 버튼으로 순서를 고친다. 터치와 키보드로 같은 작업을 할 수 있게 한다. |
| 5. AI에 보낼 범위를 저자가 정하는가 | 사진의 선택 구역만 전송한다. 초안에 손을 댄 뒤 저자가 적용하며, 재선택하기 전에는 다른 사진의 위치를 이어 쓰지 않는다. |
| 6. 여러 과목의 노트를 빠르게 되찾는가 | 과목별 목록, 숫자를 고려한 제목 순, 전사·블록 검색, 북마크 가능한 블록 주소를 사용한다. |
| 7. 공유하기 전에 독자 화면을 확인하는가 | 로그인한 작성자가 저장본을 읽기 화면으로 미리 보고 필요하면 인쇄한다. |
| 8. 비공개 편집이 공개본에 섞이지 않는가 | 공개본을 별도 저장하고, 사용자가 갱신할 때 선택한 본문과 블록, 보드, 원본 파일 범위만 반영한다. |
| 9. 읽는 사람이 원본과 정리본 사이를 오갈 수 있는가 | 글에서 사진의 연결 위치로 이동하고 다시 같은 블록으로 돌아간다. 모바일에서는 본문과 목차가 폭에 맞춰 읽힌다. |
| 10. 학기가 끝난 뒤 정리 내용을 다시 사용할 수 있는가 | 수정 가능한 Markdown과 인쇄 가능한 읽기 화면을 제공한다. 원본·배치·편집 데이터가 함께 들어가는 백업과 여러 회차의 공개 목록은 뒤이어 검토할 후보로 둔다. |

종이에서 시작할 때는 iPad **파일 → 더 보기 → 문서 스캔**에서 여백과 화살표가 남도록 모서리를 조정해 여러 장을 PDF로 저장할 수 있다. 노트 앱에서 시작할 때도 먼저 보존할 페이지나 사진을 내보내는 흐름이 일관된다. 원본을 기울기 보정이나 쪽 재배치로 바꾸면 위치의 기준도 달라진다. 새 파일을 올린 경우 연결 위치를 새로 정하는 방식을 사용한다. [Apple 문서 스캔](https://support.apple.com/en-us/108963) · [Adobe Scan 페이지 편집](https://www.adobe.com/devnet-docs/adobescan/ios/en/modify.html) · [Zotero 원본 쪽 수정과 주석](https://www.zotero.org/support/pdf_reader)

학기가 끝난 뒤 자료를 다루는 선례도 검토했다. UC San Diego의 이산수학 자료는 한 주차에서 읽기용 웹 페이지, PDF, LaTeX, 원문 HTML을 제공한다. TU Delft CTB3330은 여러 학기 판본과 원본 작성 위치를 연결한다. Astra의 공개 링크는 작성자가 마지막으로 게시한 판본으로 이어진다. 강의 여러 회차를 묶어 보여주거나 특정 학기의 판본을 계속 인용해야 할 때는 별도의 과목 목록과 판본 링크가 유용하다. [UCSD CSE 20 4주차](https://archive-discrete-math-for-cs.github.io/sp24-discrete-math-for-cs.github.io/website/unit4.html) · [TU Delft 판본·인용 안내](https://oit.tudelft.nl/CTB3330/2024/credits.html)
