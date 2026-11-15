(async function () {
    const params = new URLSearchParams(location.search);
    const id = params.get('id');
    const img = document.getElementById('preview');

    if (!id) return;

    const res = await chrome.runtime.sendMessage({ action: 'getImage', id });
    if (!res?.dataUrl) {
        document.title = '画像を読み込めませんでした';
        return;
    }

    const blob = await (await fetch(res.dataUrl)).blob();
    const blobUrl = URL.createObjectURL(blob);

    img.onload = () => {
        document.title = `Screenshot (${img.naturalWidth}×${img.naturalHeight})`;
    };
    img.src = blobUrl;

    // クリックで「画面フィット ⇔ 原寸大表示」を切り替え
    img.addEventListener('click', () => {
        document.body.classList.toggle('actual-size');
    });

    window.addEventListener('beforeunload', () => {
        URL.revokeObjectURL(blobUrl);
    });
})();