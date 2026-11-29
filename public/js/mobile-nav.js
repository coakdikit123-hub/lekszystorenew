// Navbar menu mobile untuk halaman selain beranda.
// Tampilan drawer mengikuti sidebar "Menu Utama" di halaman beranda.
(function () {
    'use strict';

    var LINKS = [
        { href: 'index.html', label: 'Beranda', icon: 'fa-house' },
        { href: 'order-status.html', label: 'Cek Pesanan', icon: 'fa-receipt' },
        { href: 'order-status.html#reviewSection', label: 'Beri Testimoni', icon: 'fa-star' },
        { href: 'warranty.html', label: 'Claim Garansi', icon: 'fa-headset' },
        { href: 'saluran.html', label: 'Saluran', icon: 'fa-bullhorn' },
        { href: 'tips.html', label: 'Tips & Trik', icon: 'fa-lightbulb' }
    ];

    function currentPage() {
        var parts = window.location.pathname.split('/');
        return parts[parts.length - 1] || 'index.html';
    }

    function injectStyles() {
        if (document.getElementById('lz-mnav-style')) return;
        var style = document.createElement('style');
        style.id = 'lz-mnav-style';
        style.textContent = [
            '#lzMnavToggle{display:none;align-items:center;justify-content:center;width:36px;height:36px;border-radius:8px;',
            'background:rgba(30,41,59,.4);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);',
            'border:1px solid rgba(255,255,255,.08);box-shadow:0 4px 20px rgba(0,0,0,.1);color:#ccc3d8;',
            'cursor:pointer;margin-left:8px;flex:none;font-size:14px;transition:color .2s ease;}',
            '#lzMnavToggle:hover{color:#d2bbff;}',
            '@media (max-width:767px){#lzMnavToggle{display:inline-flex;}}',
            '.lz-mnav-overlay{position:fixed;inset:0;background:rgba(0,0,0,.85);z-index:1001;opacity:0;',
            'pointer-events:none;transition:opacity .3s;backdrop-filter:blur(5px);-webkit-backdrop-filter:blur(5px);}',
            '.lz-mnav-overlay.open{opacity:1;pointer-events:all;}',
            '.lz-mnav-drawer{width:280px;position:fixed;left:-300px;top:0;bottom:0;',
            'background:linear-gradient(165deg,#0f111a,#1a1d30);z-index:1002;padding:25px;',
            'display:flex;flex-direction:column;transition:transform .3s;box-sizing:border-box;',
            'border-right:1px solid rgba(88,166,255,.15);transform:translateX(-100%);}',
            '.lz-mnav-drawer.open{transform:translateX(0);left:0;}',
            '.lz-mnav-head{display:flex;justify-content:space-between;align-items:center;',
            'margin-bottom:20px;border-bottom:1px solid rgba(255,255,255,.08);padding-bottom:15px;}',
            '.lz-mnav-brand{display:flex;align-items:center;gap:12px;font-size:1.2rem;font-weight:700;}',
            '.lz-mnav-brand i,.lz-mnav-brand span{background:linear-gradient(90deg,#d2bbff,#ffb0cd);',
            '-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;color:transparent;}',
            '.lz-mnav-brand i{font-size:1.1rem;}',
            '.lz-mnav-close{width:35px;height:35px;background:rgba(255,255,255,.05);border:none;',
            'border-radius:10px;color:#94a3b8;cursor:pointer;font-size:15px;}',
            '.lz-mnav-menu{flex-grow:1;overflow-y:auto;padding-right:5px;}',
            '.lz-mnav-menu::-webkit-scrollbar{width:4px;}',
            '.lz-mnav-menu::-webkit-scrollbar-track{background:#1a1d2e;border-radius:10px;}',
            '.lz-mnav-menu::-webkit-scrollbar-thumb{background:linear-gradient(135deg,#58a6ff,#bc66ff);border-radius:10px;}',
            '.lz-mnav-guide{background:rgba(255,255,255,.03);border:1px solid rgba(255,255,255,.08);',
            'border-radius:12px;margin-bottom:20px;}',
            '.lz-mnav-guide summary{padding:12px 15px;font-weight:700;font-size:.85rem;cursor:pointer;',
            'display:flex;justify-content:space-between;color:#dae2fd;list-style:none;}',
            '.lz-mnav-guide summary::-webkit-details-marker{display:none;}',
            '.lz-mnav-guide summary::after{content:"\\f0d7";font-family:"Font Awesome 6 Free";font-weight:900;',
            'background:linear-gradient(135deg,#58a6ff,#bc66ff,#ff85e0);-webkit-background-clip:text;',
            '-webkit-text-fill-color:transparent;}',
            '.lz-mnav-guide .lz-mnav-guide-body{padding:0 15px 15px;font-size:.8rem;color:#94a3b8;line-height:1.6;}',
            '.lz-mnav-links{display:flex;flex-direction:column;gap:8px;}',
            '.lz-mnav-link{padding:14px 18px;border-radius:12px;text-decoration:none;color:#94a3b8;',
            'font-weight:600;display:flex;align-items:center;gap:15px;background:rgba(255,255,255,.02);',
            'border:1px solid transparent;transition:all .2s;font-size:14px;}',
            '.lz-mnav-link i{width:20px;text-align:center;background:linear-gradient(135deg,#58a6ff,#bc66ff,#ff85e0);',
            '-webkit-background-clip:text;-webkit-text-fill-color:transparent;}',
            '.lz-mnav-link:hover{background:rgba(188,102,255,.15);color:#f3f4f6;',
            'border-color:rgba(188,102,255,.3);transform:translateX(5px);}',
            '.lz-mnav-link.active{background:rgba(188,102,255,.15);color:#f3f4f6;border-color:rgba(188,102,255,.3);}',
            '.lz-mnav-footer{margin-top:auto;padding-top:15px;border-top:1px solid rgba(255,255,255,.08);text-align:center;}',
            '.lz-mnav-footer p{color:#94a3b8;font-size:12px;margin:0;}',
            '.lz-mnav-social{display:flex;gap:12px;justify-content:center;margin-top:10px;}',
            '.lz-mnav-social a{width:40px;height:40px;border-radius:10px;border:1px solid rgba(255,255,255,.08);',
            'background:rgba(255,255,255,.03);display:flex;align-items:center;justify-content:center;',
            'transition:all .2s;text-decoration:none;}',
            '.lz-mnav-social a:hover{transform:translateY(-3px);border-color:#58a6ff;box-shadow:0 5px 15px rgba(88,166,255,.2);}',
            '.lz-mnav-social .ig{color:#ff85e0;}.lz-mnav-social .tk{color:#fff;}.lz-mnav-social .wa{color:#25D366;}',
            '@media (min-width:768px){.lz-mnav-drawer,.lz-mnav-overlay{display:none!important;}}'
        ].join('');
        document.head.appendChild(style);
    }

    function init() {
        // Halaman beranda sudah punya sidebar sendiri.
        if (document.getElementById('sidebar') || document.getElementById('lzMnavDrawer')) return;
        var nav = document.querySelector('nav');
        if (!nav) return;

        injectStyles();

        var overlay = document.createElement('div');
        overlay.className = 'lz-mnav-overlay';
        overlay.id = 'lzMnavOverlay';

        var drawer = document.createElement('aside');
        drawer.className = 'lz-mnav-drawer';
        drawer.id = 'lzMnavDrawer';
        drawer.setAttribute('aria-hidden', 'true');

        var page = currentPage();
        var linksHtml = LINKS.map(function (item) {
            var active = item.href === page || (item.href === 'index.html' && page === '');
            return '<a class="lz-mnav-link' + (active ? ' active' : '') + '" href="' + item.href + '">' +
                '<i class="fas ' + item.icon + '"></i><span>' + item.label + '</span></a>';
        }).join('');

        drawer.innerHTML =
            '<div class="lz-mnav-head">' +
                '<div class="lz-mnav-brand"><i class="fas fa-compass"></i><span>Menu Utama</span></div>' +
                '<button class="lz-mnav-close" type="button" aria-label="Tutup menu"><i class="fas fa-xmark"></i></button>' +
            '</div>' +
            '<div class="lz-mnav-menu">' +
                '<details class="lz-mnav-guide">' +
                    '<summary>Panduan Order</summary>' +
                    '<div class="lz-mnav-guide-body">' +
                        '1. Pilih produk<br>' +
                        '2. Klik tombol keranjang.<br>' +
                        '3. Isi data pemesanan.<br>' +
                        '4. Scan QRIS.<br>' +
                        '5. Unggah bukti bayar, otomatis diarahkan ke WhatsApp admin.<br>' +
                        '<b>Pesanan akan diproses oleh Admin kami!</b>' +
                    '</div>' +
                '</details>' +
                '<nav class="lz-mnav-links">' + linksHtml + '</nav>' +
            '</div>' +
            '<div class="lz-mnav-footer">' +
                '<p>Social Media</p>' +
                '<div class="lz-mnav-social">' +
                    '<a href="https://www.instagram.com/lekszystore" class="ig" target="_blank" rel="noopener" aria-label="Instagram"><i class="fab fa-instagram"></i></a>' +
                    '<a href="https://www.tiktok.com/@lekszystore" class="tk" target="_blank" rel="noopener" aria-label="TikTok"><i class="fab fa-tiktok"></i></a>' +
                    '<a href="https://wa.me/6285810630431" class="wa" target="_blank" rel="noopener" aria-label="WhatsApp"><i class="fab fa-whatsapp"></i></a>' +
                '</div>' +
            '</div>';

        document.body.appendChild(overlay);
        document.body.appendChild(drawer);

        var toggle = document.createElement('button');
        toggle.id = 'lzMnavToggle';
        toggle.type = 'button';
        toggle.setAttribute('aria-label', 'Buka menu');
        toggle.innerHTML = '<i class="fas fa-bars"></i>';

        var container = nav.firstElementChild || nav;
        var lastChild = container.lastElementChild;
        if (lastChild && lastChild.tagName !== 'A') {
            lastChild.appendChild(toggle);
        } else {
            container.appendChild(toggle);
        }

        function open() {
            drawer.classList.add('open');
            overlay.classList.add('open');
            drawer.setAttribute('aria-hidden', 'false');
        }

        function close() {
            drawer.classList.remove('open');
            overlay.classList.remove('open');
            drawer.setAttribute('aria-hidden', 'true');
        }

        toggle.addEventListener('click', open);
        overlay.addEventListener('click', close);
        drawer.querySelector('.lz-mnav-close').addEventListener('click', close);
        drawer.querySelectorAll('.lz-mnav-link').forEach(function (link) {
            link.addEventListener('click', close);
        });
        document.addEventListener('keydown', function (event) {
            if (event.key === 'Escape') close();
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
