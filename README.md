# 비즈 도안 메이커 (MARD 221색)

휴대폰·PC 브라우저에서 주소로 여는 웹사이트(GitHub Pages). 사진은 기기 밖으로 나가지 않습니다. 설계: PROJECT_SPEC.md (프로젝트 폴더 docs/).

## 실행
```
npm install
npm run dev      # 개발 서버
npm test         # Vitest
npm run build    # dist/ 에 빌드
```

## 현재 단계: v0.1 '내 색'
- 221색 격자, 칩 탭으로 보유 표시(기기 localStorage `beads.inventory.v1`에 색번호로 저장)
- 칩 아래에 HEX 표시(색 이름은 표시하지 않음)
- 계열 탭(보유 수), 검색(색번호 H07→H7, HEX는 # 또는 4자리 이상), '가진 색만', 계열·전체 일괄 선택/해제 + 5초 되돌리기
- 내보내기(텍스트 코드 `MARD221:A1,…`, JSON 파일) / 가져오기(합치기·덮어쓰기, 모르는 번호 안내)

Color data from https://beiyapd.com/color-data (CC BY 4.0), 값 수정 없음.
