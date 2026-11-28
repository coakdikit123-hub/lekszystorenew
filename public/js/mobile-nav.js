// Navbar menu mobile untuk halaman selain beranda.
// Menambahkan tombol hamburger + drawer berisi tautan Menu Cepat.
(function () {
    'use strict';

    var LINKS = [
        { href: 'index.html', label: 'Beranda', icon: 'fa-house' },
        { href: 'order-status.html', label: 'Cek Pesanan', icon: 'fa-receipt' },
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
            '#lzMnavToggle{display:none;align-items:center;justify-content:center;width:36px;height:36px;border-radius:10px;',
            'background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.08);color:#dae2fd;',
            'cursor:pointer;margin-left:8px;flex:none;transition:color .2s ease,background .2s ease;}',
            '#lzMnavToggle:hover{color:#d2bbff;background:rgba(255,255,255,.1);}',
            '@media (max-width:767px){#lzMnavToggle{display:inline-flex;}}',
            '.lz-mnav-overlay{position:fixed;inset:0;background:rgba(2,6,23,.72);backdrop-filter:blur(4px);',
            'z-index:99;opacity:0;pointer-events:none;transition:opacity .25s ease;}',
            '.lz-mnav-overlay.open{opacity:1;pointer-events:auto;}',
            '.lz-mnav-drawer{position:fixed;top:0;bottom:0;left:0;width:280px;max-width:85vw;background:#0b1326;',
            'border-right:1px solid rgba(255,255,255,.08);z-index:100;transform:translateX(-100%);',
            'transition:transform .28s ease;display:flex;flex-direction:column;padding:16px;box-sizing:border-box;}',
            '.lz-mnav-drawer.open{transform:translateX(0);}',
            '.lz-mnav-head{display:flex;align-items:center;justify-content:space-between;padding-bottom:14px;',
            'border-bottom:1px solid rgba(255,255,255,.08);margin-bottom:14px;}',
            '.lz-mnav-brand{display:flex;align-items:center;gap:10px;color:#dae2fd;font-weight:700;font-size:15px;}',
            '.lz-mnav-brand img{width:30px;height:30px;border-radius:8px;}',
            '.lz-mnav-close{width:32px;height:32px;border-radius:8px;border:1px solid rgba(255,255,255,.08);',
            'background:rgba(255,255,255,.06);color:#dae2fd;cursor:pointer;display:flex;align-items:center;justify-content:center;}',
            '.lz-mnav-links{display:flex;flex-direction:column;gap:6px;overflow-y:auto;}',
            '.lz-mnav-link{display:flex;align-items:center;gap:12px;padding:11px 12px;border-radius:10px;',
            'color:#ccc3d8;text-decoration:none;font-size:13px;font-weight:600;transition:background .2s ease,color .2s ease;}',
            '.lz-mnav-link i{width:18px;text-align:center;font-size:14px;}',
            '.lz-mnav-link:hover{background:rgba(255,255,255,.06);color:#d2bbff;}',
            '.lz-mnav-link.active{background:rgba(124,58,237,.18);color:#d2bbff;}',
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
                '<div class="lz-mnav-brand"><img src="/gambar/logo2.png" alt="LekszyStore">LekszyStore</div>' +
                '<button class="lz-mnav-close" type="button" aria-label="Tutup menu"><i class="fas fa-xmark"></i></button>' +
            '</div>' +
            '<nav class="lz-mnav-links">' + linksHtml + '</nav>';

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
