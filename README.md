# AirZip

Apple Human Interface Guidelines (Liquid Glass + Standard Materials) 디자인 감성과 알집(ALZip)의 핵심 압축·해제 기능을 결합한 Windows용 데스크톱 압축 유틸리티입니다.

[![Windows 바로 다운로드](https://img.shields.io/badge/Windows_%EB%B0%94%EB%A1%9C_%EB%8B%A4%EC%9A%B4%EB%A1%9C%EB%93%9C-AirZip_Setup_v1.0.0-007AFF?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/Sgh1101/airzip/releases/latest/download/AirZip-Setup-1.0.0.exe)

> 위 버튼을 누르면 GitHub 릴리스 페이지를 거치지 않고 설치 파일(`AirZip-Setup-1.0.0.exe`)이 바로 다운로드됩니다.

## 주요 기능

- **Apple HIG 기반 UI & Windows UX 조화**
  - 반투명 Liquid Glass 사이드바·툴바·시트 모달 + 가독성 높은 Standard Materials 파일 목록
  - 라이트 / 다크 / 시스템 자동 테마, 우측 접이식 정보(Inspector) 패널, Windows 우측 상단 창 컨트롤
- **알집(ALZip) 핵심 기능 완비**
  - **알아서 풀기**: 단일 루트 폴더는 이중 폴더 없이 바로 해제, 다중 파일은 자동 하위 폴더 생성
  - **여기에 풀기 / 지정 폴더에 풀기 / 선택 항목만 풀기** (덮어쓰기·건너뛰기·자동 이름 변경)
  - **압축하기**: `ZIP`, `7Z`, `TAR`, `TAR.GZ` · 5단계 압축률(저장~울트라) · **AES-256 암호화**(7Z 파일명 암호화 포함) · **분할 압축**(10MB~4GB)
  - **편집 및 유틸리티**: 압축 파일 내 파일 추가/삭제, 무결성 검사, 드래그 앤 드롭, 더블클릭 즉시 실행
- **폭넓은 포맷 지원**
  - `ZIP`, `7Z`, `RAR`(RAR4/RAR5 및 암호 RAR 지원 — `node-unrar-js` WASM), `EGG`, `ALZ`(UTF-8/CP949 한글 파일명), `TAR`, `GZ`, `TGZ`, `BZ2`, `XZ`, `ISO`, `CAB`, `JAR`, `APK`, `WIM`, `ARJ`, `LZH`
- **Quick Look 미리보기**
  - 압축을 풀지 않고 `Space` 키로 이미지·텍스트·소스 코드를 즉시 확인
- **Windows 탐색기 우클릭 연동 & 미니 플로팅 HUD**
  - 관리자 권한 없이 `HKCU`에 우클릭 메뉴 및 더블클릭 기본 연결 등록
  - 우클릭 **알아서 풀기 / 여기에 풀기 / 빠른 ZIP 압축** 시 작은 반투명 진행 바(미니 HUD)만 띄우고 완료 후 자동 종료
  - 시스템 트레이 상주 지원으로 재실행 시 즉시 오픈

## 시작하기

```bash
npm install
npm start
```

### Windows 단독 실행 파일 / 설치 파일 빌드

```bash
# 포터블 실행 파일 빌드
npm run build:exe

# Windows NSIS 설치 마법사 빌드 (release/AirZip-Setup-1.0.0.exe)
npm run build:installer
```

## 기술 스택

- **Electron** (Desktop Runtime, System Tray, Frameless Window)
- **7zip-bin (`7za.exe`)** — ZIP / 7Z / TAR / GZ / BZ2 / XZ / ISO / CAB 등
- **node-unrar-js (WASM)** — RAR4 / RAR5 / 암호 RAR 해제
- **Native JS Parser (`src/koreanArchive.js`)** — `.egg` / `.alz` 한국 포맷 지원

## 라이선스

[MIT License](LICENSE)
