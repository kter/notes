/**
 * アプリケーションの日本語翻訳定義ファイル。
 * 全 UI テキストを名前空間ごとにまとめた定数オブジェクト ja と、
 * 翻訳キーの構造型 TranslationKeys をエクスポートする。
 *
 * 主なエクスポート:
 * - ja: 日本語翻訳オブジェクト
 * - TranslationKeys: 翻訳オブジェクトの構造型（ja.ts が正とする）
 *
 * 呼び出し関係: LanguageContext から effectiveLanguage に応じて参照される。
 */
// Japanese translations

export const ja = {
  // Common
  common: {
    retry: "再試行",
    close: "閉じる",
    save: "保存",
    cancel: "キャンセル",
    confirm: "確認",
    delete: "削除",
    edit: "編集",
    create: "作成",
    loading: "読み込み中...",
    error: "エラー",
    success: "成功",
    saved: "保存しました",
    copy: "コピー",
    copied: "コピーしました",
    done: "完了",
    days: "日",
    year: "年",
  },

  // Settings
  settings: {
    title: "設定",
    description: "アプリケーションの設定を変更します",
    aiModel: "AIモデル",
    aiModelDescription: "要約、チャットで使用するAIモデルを選択します",
    selectModel: "モデルを選択",
    language: "言語",
    languageDescription: "アプリケーションとAI出力の言語を設定します",
    selectLanguage: "言語を選択",
    loadError: "設定の読み込みに失敗しました",
    saveError: "設定の保存に失敗しました",
    apiKeysTitle: "APIキー",
    apiKeysDescription: "外部クライアントからフォルダやノートを操作するためのAPIキーを発行します。",
    apiKeysEmpty: "APIキーはまだありません。",
    apiKeysNameLabel: "キー名",
    apiKeysNamePlaceholder: "外部クライアント",
    apiKeysCreateButton: "APIキーを作成",
    apiKeysCreateError: "APIキーの作成に失敗しました",
    apiKeysListError: "APIキーの読み込みに失敗しました",
    apiKeysRevokeButton: "失効",
    apiKeysRevokeConfirm: "このAPIキーを失効しますか？",
    apiKeysRevokeError: "APIキーの失効に失敗しました",
    apiKeysCreatedTitle: "新しいAPIキー",
    apiKeysCreatedDescription: "このシークレットは今だけ表示されます。必ず控えてください。",
    apiKeysLastUsed: "最終使用",
    apiKeysNeverUsed: "未使用",
    passkeysTitle: "パスキー",
    passkeysDescription:
      "パスキーを登録すると、デバイスの生体認証やセキュリティキーでパスワードなしにサインインできます。",
    passkeysEmpty: "パスキーはまだ登録されていません。",
    passkeysAddButton: "パスキーを追加",
    passkeysAddError: "パスキーの登録に失敗しました",
    passkeysListError: "パスキーの読み込みに失敗しました",
    passkeysDeleteButton: "削除",
    passkeysDeleteConfirm: "このパスキーを削除しますか？",
    passkeysDeleteError: "パスキーの削除に失敗しました",
    passkeysCreatedAt: "登録日",
    passkeysUnnamed: "パスキー",
    exportTitle: "データエクスポート",
    exportDescription: "すべてのノートをZIP形式でエクスポートします。",
    exportButton: "ZIPをダウンロード",
    supportTitle: "開発者をサポート",
    supportDescription: "このアプリが気に入ったら、Ko-fiでサポートをご検討ください。",
  },

  // Sidebar
  sidebar: {
    folders: "フォルダ",
    allNotes: "すべてのノート",
    newFolder: "新規フォルダ",
    settings: "設定",
    logout: "ログアウト",
    deleteConfirm: "このフォルダを削除しますか？",
    collapseSidebar: "サイドバーを折りたたむ",
    expandSidebar: "サイドバーを展開",
    folderName: "フォルダ名",
    addFolder: "フォルダを追加",
    confirmCreate: "作成を確定",
    cancelCreate: "作成をキャンセル",
  },

  // Note list
  noteList: {
    notes: "ノート",
    newNote: "新規ノート",
    noNotes: "ノートがありません",
    noSearchResults: "「{{query}}」に一致するノートが見つかりませんでした",
    searchPlaceholder: "ノートを検索...",
    untitled: "無題",
    deleteNote: "ノートを削除",
    deleteConfirm: "このノートを削除しますか？",
    noContent: "内容なし",
    createOne: "作成する",
    renameFolder: "フォルダ名を変更",
    deleteFolder: "フォルダを削除",
    noteCount: "{{count}}件のノート",
    noteCountSingular: "{{count}}件のノート",
    addNote: "ノートを追加",
    collapseNoteList: "ノートリストを折りたたむ",
    expandNoteList: "ノートリストを展開",
  },

  // Editor
  editor: {
    title: "タイトル",
    titlePlaceholder: "タイトルを入力...",
    contentPlaceholder: "ノートを入力...",
    lastSaved: "最終保存",
    unsaved: "未保存",
    unsavedStrictMismatch: "保存された内容と一致しません",
    unsavedLooseMismatch: "変更が保存されていません",
    characters: "文字数",
    noNoteSelected: "ノートが選択されていません",
    selectNoteHint: "リストからノートを選択するか、新規作成してください",
    summarize: "要約",
    summarizing: "要約中...",
    chat: "チャット",
    export: "エクスポート",
    print: "印刷",
    markdown: "Markdown (.md)",
    plainText: "プレーンテキスト (.txt)",
    preview: "プレビュー",
    showEditor: "エディタを表示",
    hideEditor: "エディタを隠す",
    resizeEditorPreview: "エディタとプレビューの幅を変更",
    previewPlaceholder: "プレビューを見るには書き始めてください...",
    noteTitlePlaceholder: "ノートのタイトル",
    noteContentPlaceholder: "Markdownでノートを書き始めましょう...",
    summarizeNote: "ノートを要約",
    toggleChat: "チャットを切り替え",
    exportNote: "ノートをエクスポート",
    moveToFolder: "ノートをフォルダに移動",
    printPreview: "プレビューを印刷",
    share: "共有",
    shareNote: "ノートを共有",
    uploading: "アップロード中...",
    imageUploadFailed: "画像をアップロードできませんでした。もう一度ドロップするか、貼り付けてください。",
    fullscreen: "フルスクリーン",
    exitFullscreen: "フルスクリーン終了",
    imageTooLarge: "画像が大きすぎます。10MB未満の画像を使用してください。",
    useLivePreview: "ライブプレビュー表示に切替",
    useRawText: "生テキスト表示に切替",
  },

  // AI Panel
  ai: {
    title: "AI アシスタント",
    summarize: "要約",
    summarizing: "要約中...",
    chat: "チャット",
    chatPlaceholder: "質問を入力...",
    send: "送信",
    clearChat: "クリア",
    closeAIChat: "AIチャットを閉じる",
    chatFailed: "質問を処理できませんでした。もう一度お試しください。",
    retryMessage: "再試行",
    summary: "要約",
    emptyNote: "ノートの内容がありません",
    chatContext: "チャットコンテキスト",
    currentNote: "現在のノート",
    currentFolder: "現在のフォルダ",
    allNotes: "すべてのノート",
    noFolderSelected: "フォルダが選択されていません",
    noteContextRequired: "質問を送るには、ノートを開くか、別のコンテキストを選んでください。",
    allNotesAndFolders: "すべてのノートとフォルダ",
    untitled: "無題",
    howCanIHelp: "何かお手伝いできますか？",
    askAboutNote: "ノートについて質問してください。",
    askAboutFolder: "フォルダについて質問してください。",
    askAboutNotes: "ノートについて質問してください。",
    askAboutCurrentNote: "現在のノートについて質問...",
    askAboutThisFolder: "このフォルダについて質問...",
    askAboutAllNotes: "すべてのノートについて質問...",
    openAIChat: "AIチャットを開く",
    selection: "選択範囲",
    selectedLines: "選択テキスト（{{count}}行）",
    askAboutSelection: "選択テキストについて質問してください。",
    askAboutCurrentSelection: "選択テキストについて質問...",
    noTextSelected: "テキストが選択されていません",
  },

  // AI Edit
  aiEdit: {
    edit: "編集",
    editPlaceholder: "編集内容を説明してください...",
    accept: "適用",
    reject: "却下",
    accepted: "編集を適用しました",
    rejected: "編集を却下しました",
    noNoteForEdit: "編集するノートを選択してください",
    noChanges: "変更はありませんでした",
    reviewInEditor: "編集案の確認はエディターで行ってください",
    tokenLimitExceeded: "エラー: 月間トークン上限に達しました。来月以降にお試しいただくか、設定を変更してください。",
    editFailed: "エラー: 編集に失敗しました。もう一度お試しください。",
    contentChanged: "ノートの内容が変わりました。編集したい箇所を選び直すか、改めて編集を依頼してください。",
  },

  // Auth
  landing: {
    appName: "Notes",
    getStarted: "はじめる",
    heroTitle: "AIでもっと便利に使えるノート",
    heroDescription: "Macのメモアプリのような使い心地で、AI要約と質問機能も使えます。考えを整理し、ノートから必要な情報をすぐに見つけられます。",
    startFree: "無料ではじめる",
    foldersTitle: "フォルダで整理",
    foldersDescription: "Macのメモアプリと同じように、ノートをフォルダに分けて整理できます。",
    summaryTitle: "AI要約",
    summaryDescription: "ワンクリックで、AIがノートの要点をまとめます。",
    chatTitle: "ノートについて質問",
    chatDescription: "ノートの内容について質問すると、Claudeが答えます。",
    footer: "Next.js、FastAPI、Amazon Bedrockを使用しています",
  },

  auth: {
    welcomeBack: "おかえりなさい",
    signInDescription: "アカウントにログインしてください",
    signIn: "ログイン",
    signingIn: "ログイン中...",
    credentialsRequired: "メールアドレスとパスワードを入力してください",
    invalidCredentials: "メールアドレスとパスワードを確認して、もう一度お試しください。",
    signInFailed: "ログインできませんでした",
    or: "または",
    signInWithPasskey: "パスキーでログイン",
    passkeyHint: "メールアドレスだけでログインできます",
    passkeyEmailRequired: "メールアドレスを入力してから、パスキーでログインしてください",
    passkeySignInFailed: "パスキーでログインできませんでした",
    noAccount: "アカウントをお持ちでない方",
    signUp: "新規登録",
    backHome: "← ホームへ戻る",
    createAccountTitle: "アカウントを作成",
    registrationDescription: "AIを使ってノートを整理しましょう",
    passwordRequirements: "英大文字、英小文字、数字、記号を含む8文字以上",
    confirmPassword: "パスワード（確認）",
    passwordsDoNotMatch: "パスワードが一致しません",
    passwordTooShort: "パスワードは8文字以上で入力してください",
    createAccount: "アカウントを作成",
    creatingAccount: "アカウントを作成中...",
    registrationFailed: "アカウントを作成できませんでした",
    accountExists: "このメールアドレスはすでに登録されています。",
    verifyEmail: "メールアドレスを確認",
    codeSent: "{email} に確認コードを送信しました",
    verificationCode: "確認コード",
    verifying: "確認中...",
    verifyAndSignIn: "確認してログイン",
    confirmationFailed: "メールアドレスを確認できませんでした",
    invalidCode: "確認コードを確かめて、もう一度お試しください。",
    expiredCode: "確認コードの有効期限が切れています。",
    alreadyHaveAccount: "アカウントをお持ちの方",
    login: "ログイン",
    register: "登録",
    email: "メールアドレス",
    password: "パスワード",
  },

  // Language names
  languages: {
    auto: "自動（ブラウザ設定）",
    ja: "日本語",
    en: "English",
  },

  // Navigation (mobile)
  nav: {
    folders: "フォルダ",
    notes: "ノート",
    editor: "エディタ",
    chat: "チャット",
    viewFolders: "フォルダを表示",
    viewNotes: "ノートを表示",
    viewEditor: "エディタを表示",
    viewChat: "チャットを表示",
  },

  // Sync status
  sync: {
    workspaceLoadFailed: "ワークスペースを読み込めませんでした。",
    online: "オンライン",
    offline: "オフライン",
    syncing: "同期中...",
    pendingChanges: "{{count}}件の未同期",
    syncComplete: "同期完了",
    syncError: "同期エラー",
    savedLocally: "ローカルに保存",
    savingRemote: "リモートに保存中...",
    failedSavedLocally: "同期失敗（ローカル保存済み）",
    remoteSaveFailed: "ローカルには保存されましたが、リモートへの保存に失敗しました",
    savedVerified: "保存済み（検証完了）",
    serverSyncFailed: "サーバー同期に失敗しました",
    offlineSyncUnavailable: "オフラインのため同期できません",
    localSaveFailed: "ローカル保存に失敗しました",
    conflictReloaded: "競合を検出したため最新状態を再読み込みしました",
    retryingIn: "{{seconds}}秒後にリトライ...",
    sessionExpired: "セッションが切れました。再度サインインしてください。",
    retryExhausted: "複数回試行しましたが同期に失敗しました（ローカルに保存済み）。",
  },

  // Share
  share: {
    copyError: "共有リンクをコピーできませんでした。上の欄でURLを選択し、手動でコピーしてください。",
    loadError: "共有状態を確認できませんでした。",
    title: "ノートを共有",
    description: "このリンクを知っている人は誰でもこのノートを閲覧できます",
    copyLink: "共有リンクをコピー",
    copied: "コピーしました！",
    revokeShare: "共有を解除",
    revokeConfirm: "このノートの共有を解除しますか？",
    createShare: "共有リンクを作成",
    noShare: "このノートは共有されていません",
    viewOnlyNotice: "読み取り専用",
  },

  // Token Usage
  tokenUsage: {
    title: "言語モデルトークン使用量",
    used: "使用済みトークン",
    limit: "月間上限",
    resetDate: "リセット日",
    exceeded: "月間のトークン上限に達しました。使用量は来月の初めにリセットされます。",
  },

  // Weather
  weather: {
    title: "天気",
    temperature: "気温",
    lastUpdated: "更新",
    locationConsent: "天気を表示するための位置情報の利用",
    locationDescription: "現在地の天気を取得するため、位置情報をOpen-Meteoに送信します。このアプリには位置情報を保存しません。",
    allowLocation: "許可する",
    condition: {
      clearSky: "快晴",
      mainlyClear: "ほぼ晴れ",
      partlyCloudy: "一部曇り",
      overcast: "曇り",
      fog: "霧",
      drizzle: "霧雨",
      rain: "雨",
      snow: "雪",
      rainShowers: "にわか雨",
      thunderstorm: "雷雨",
      unknown: "不明",
    },
  },

  // Sunlight Map
  sunlightMap: {
    title: "日照マップ",
    description: "地球上の現在の昼夜エリア",
    yourLocation: "現在地",
  },
  // Shared note public page
  shared: {
    errorNoToken: "無効な共有リンクです（トークンがありません）",
    errorNotFound: "この共有ノートは見つからないか、共有が解除されています。",
    errorExpired: "この共有リンクは有効期限切れです。",
    errorFailed: "共有ノートの読み込みに失敗しました。",
    notFoundTitle: "見つかりません",
    errorFallback: "この共有ノートを読み込めませんでした。",
    goHome: "ホームへ",
    appName: "Notes App",
    logIn: "ログイン",
    signUpFree: "無料で登録",
    sharedNoteBadge: "共有ノート",
    readOnly: "読み取り専用",
    untitled: "無題",
    lastUpdated: "最終更新：",
    noContent: "*内容なし*",
    ctaTitle: "AIでノートを作成しましょう",
    ctaDescription:
      "AIを活用したノートアプリで、多くのユーザーが思考を整理しています。自動タグ付け、要約、スマート検索が無料で利用できます。",
    getStartedFree: "無料で始める",
    allRightsReserved: "All rights reserved.",
    home: "ホーム",
    signUp: "新規登録",
  },
} as const;

// Structural type for translations (allows different string values)
export type TranslationKeys = {
  common: {
    retry: string;
    close: string;
    save: string;
    cancel: string;
    delete: string;
    edit: string;
    create: string;
    loading: string;
    error: string;
    success: string;
    saved: string;
    copy: string;
    copied: string;
    done: string;
    days: string;
    year: string;
  };
  settings: {
    title: string;
    description: string;
    aiModel: string;
    aiModelDescription: string;
    selectModel: string;
    language: string;
    languageDescription: string;
    selectLanguage: string;
    loadError: string;
    saveError: string;
    apiKeysTitle: string;
    apiKeysDescription: string;
    apiKeysEmpty: string;
    apiKeysNameLabel: string;
    apiKeysNamePlaceholder: string;
    apiKeysCreateButton: string;
    apiKeysCreateError: string;
    apiKeysListError: string;
    apiKeysRevokeButton: string;
    apiKeysRevokeConfirm: string;
    apiKeysRevokeError: string;
    apiKeysCreatedTitle: string;
    apiKeysCreatedDescription: string;
    apiKeysLastUsed: string;
    apiKeysNeverUsed: string;
    passkeysTitle: string;
    passkeysDescription: string;
    passkeysEmpty: string;
    passkeysAddButton: string;
    passkeysAddError: string;
    passkeysListError: string;
    passkeysDeleteButton: string;
    passkeysDeleteConfirm: string;
    passkeysDeleteError: string;
    passkeysCreatedAt: string;
    passkeysUnnamed: string;
    exportTitle: string;
    exportDescription: string;
    exportButton: string;
    supportTitle: string;
    supportDescription: string;
  };
  sidebar: {
    folders: string;
    allNotes: string;
    newFolder: string;
    settings: string;
    logout: string;
    deleteConfirm: string;
    collapseSidebar: string;
    expandSidebar: string;
    folderName: string;
    addFolder: string;
    confirmCreate: string;
    cancelCreate: string;
  };
  noteList: {
    notes: string;
    newNote: string;
    noNotes: string;
    noSearchResults: string;
    searchPlaceholder: string;
    untitled: string;
    deleteConfirm: string;
    noContent: string;
    createOne: string;
    renameFolder: string;
    deleteFolder: string;
    noteCount: string;
    noteCountSingular: string;
    addNote: string;
    collapseNoteList: string;
    expandNoteList: string;
  };
  editor: {
    title: string;
    titlePlaceholder: string;
    contentPlaceholder: string;
    lastSaved: string;
    unsaved: string;
    unsavedStrictMismatch: string;
    unsavedLooseMismatch: string;
    characters: string;
    noNoteSelected: string;
    selectNoteHint: string;
    summarize: string;
    summarizing: string;
    chat: string;
    export: string;
    print: string;
    markdown: string;
    plainText: string;
    preview: string;
    showEditor: string;
    hideEditor: string;
    resizeEditorPreview: string;
    previewPlaceholder: string;
    noteTitlePlaceholder: string;
    noteContentPlaceholder: string;
    summarizeNote: string;
    toggleChat: string;
    exportNote: string;
    moveToFolder: string;
    printPreview: string;
    share: string;
    shareNote: string;
    uploading: string;
    imageUploadFailed: string;
    fullscreen: string;
    exitFullscreen: string;
    imageTooLarge: string;
    useLivePreview: string;
    useRawText: string;
  };
  ai: {
    title: string;
    summarize: string;
    summarizing: string;
    chat: string;
    chatPlaceholder: string;
    send: string;
    clearChat: string;
    closeAIChat: string;
    chatFailed: string;
    retryMessage: string;
    summary: string;
    emptyNote: string;
    chatContext: string;
    currentNote: string;
    currentFolder: string;
    allNotes: string;
    noFolderSelected: string;
    noteContextRequired: string;
    allNotesAndFolders: string;
    untitled: string;
    howCanIHelp: string;
    askAboutNote: string;
    askAboutFolder: string;
    askAboutNotes: string;
    askAboutCurrentNote: string;
    askAboutThisFolder: string;
    askAboutAllNotes: string;
    openAIChat: string;
    selection: string;
    selectedLines: string;
    askAboutSelection: string;
    askAboutCurrentSelection: string;
    noTextSelected: string;
  };
  aiEdit: {
    edit: string;
    editPlaceholder: string;
    accept: string;
    reject: string;
    accepted: string;
    rejected: string;
    noNoteForEdit: string;
    noChanges: string;
    reviewInEditor: string;
    tokenLimitExceeded: string;
    editFailed: string;
    contentChanged: string;
  };
  landing: {
    appName: string;
    getStarted: string;
    heroTitle: string;
    heroDescription: string;
    startFree: string;
    foldersTitle: string;
    foldersDescription: string;
    summaryTitle: string;
    summaryDescription: string;
    chatTitle: string;
    chatDescription: string;
    footer: string;
  };
  auth: {
    welcomeBack: string;
    signInDescription: string;
    signIn: string;
    signingIn: string;
    credentialsRequired: string;
    invalidCredentials: string;
    signInFailed: string;
    or: string;
    signInWithPasskey: string;
    passkeyHint: string;
    passkeyEmailRequired: string;
    passkeySignInFailed: string;
    noAccount: string;
    signUp: string;
    backHome: string;
    createAccountTitle: string;
    registrationDescription: string;
    passwordRequirements: string;
    confirmPassword: string;
    passwordsDoNotMatch: string;
    passwordTooShort: string;
    createAccount: string;
    creatingAccount: string;
    registrationFailed: string;
    accountExists: string;
    verifyEmail: string;
    codeSent: string;
    verificationCode: string;
    verifying: string;
    verifyAndSignIn: string;
    confirmationFailed: string;
    invalidCode: string;
    expiredCode: string;
    alreadyHaveAccount: string;
    login: string;
    register: string;
    email: string;
    password: string;
  };
  languages: {
    auto: string;
    ja: string;
    en: string;
  };
  nav: {
    folders: string;
    notes: string;
    editor: string;
    chat: string;
    viewFolders: string;
    viewNotes: string;
    viewEditor: string;
    viewChat: string;
  };
  sync: {
    workspaceLoadFailed: string;
    online: string;
    offline: string;
    syncing: string;
    pendingChanges: string;
    syncComplete: string;
    syncError: string;
    savedLocally: string;
    savingRemote: string;
    failedSavedLocally: string;
    remoteSaveFailed: string;
    savedVerified: string;
    serverSyncFailed: string;
    offlineSyncUnavailable: string;
    localSaveFailed: string;
    conflictReloaded: string;
    retryingIn: string;
  };
  share: {
    copyError: string;
    loadError: string;
    title: string;
    description: string;
    copyLink: string;
    copied: string;
    revokeShare: string;
    revokeConfirm: string;
    createShare: string;
    noShare: string;
    viewOnlyNotice: string;
  };
  tokenUsage: {
    title: string;
    used: string;
    limit: string;
    resetDate: string;
    exceeded: string;
  };
  weather: {
    title: string;
    temperature: string;
    lastUpdated: string;
    locationConsent: string;
    locationDescription: string;
    allowLocation: string;
    condition: {
      clearSky: string;
      mainlyClear: string;
      partlyCloudy: string;
      overcast: string;
      fog: string;
      drizzle: string;
      rain: string;
      snow: string;
      rainShowers: string;
      thunderstorm: string;
      unknown: string;
    };
  };
  sunlightMap: {
    title: string;
    description: string;
    yourLocation: string;
  };
  shared: {
    errorNoToken: string;
    errorNotFound: string;
    errorExpired: string;
    errorFailed: string;
    notFoundTitle: string;
    errorFallback: string;
    goHome: string;
    appName: string;
    logIn: string;
    signUpFree: string;
    sharedNoteBadge: string;
    readOnly: string;
    untitled: string;
    lastUpdated: string;
    noContent: string;
    ctaTitle: string;
    ctaDescription: string;
    getStartedFree: string;
    allRightsReserved: string;
    home: string;
    signUp: string;
  };
};
