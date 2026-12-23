(() => {
  const $ = id => document.getElementById(id);

  // ==========================================
  // 1. Supabase 연결
  // ==========================================

  const SUPABASE_URL = 'https://uzilmjserquywkzdygri.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_WUD02-MrOusPuThxBWfW5A_p-PhlzHu';

  // 실제 관리자 UID
  const ADMIN_UID = 'afecda8c-ba63-4823-b2fa-523f5f1fbb07';

  const supabase = window.supabase.createClient(
    SUPABASE_URL,
    SUPABASE_KEY,
    {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true
      }
    }
  );

  const PHOTO_BUCKET = 'Christmas1-photos';

  const config = {
    photos: ['🧦 우리의 사진첩', '소중한 사진을 담아줘.'],
    letter: ['🎁 너에게 쓰는 편지', '마음을 담은 편지를 적어줘.', '사랑하는 너에게,\n\n'],
    wish: ['⭐ 함께하고 싶은 것', '함께하고 싶은 일을 적어보자.', '겨울 바다 보러 가기'],
    memory: ['❤️ 우리의 추억', '소중한 순간을 남겨줘.', '우리가 처음 만났던 날...'],
    question: ['🔴 서로에게 질문', '서로에게 묻고 싶은 질문을 적어봐.', '우리의 가장 좋아하는 순간은?'],
    music: ['🎵 우리의 노래', '함께 듣고 싶은 노래를 적어줘.', '노래 제목, 가수 또는 링크']
  };

  const intro = $('intro');
  const screen = $('treeScreen');
  const envelope = $('envelope');
  const tree = $('tree');
  const treeArt = tree.querySelector('.tree-art');
  const modal = $('modal');
  const status = $('status');

  let pointer = null;
  let startY = 0;
  let distance = 0;
  let opening = false;
  let current = '';

  let isLocked = true;
  let isAdmin = false;

  let positions = {};
  let positionsLoaded = false;
  let positionBusy = false;
  let ornamentDrag = null;
  let suppressButton = null;

  let realtimeChannel = null;
  let refreshing = false;

  // 사진첩 상태
  let photoMode = 'detail';
  let photoIndex = 0;
  let photoItems = [];

  // ==========================================
  // 2. 사진첩 UI 생성
  // ==========================================

  function setupPhotoUI() {
    const gallery = $('gallery');
    const photoInput = $('photoInput');

    photoInput.accept = 'image/*';
    photoInput.multiple = true;
    photoInput.style.display = 'none';

    // 하나의 선택 메뉴에서 사진첩 보기 방식을 선택해요.
    const toolbar = document.createElement('div');
    toolbar.id = 'photoToolbar';
    toolbar.className = 'photo-toolbar album-toolbar';

    const viewLabel = document.createElement('label');
    viewLabel.className = 'photo-view-label';
    viewLabel.htmlFor = 'photoViewSelect';
    viewLabel.textContent = '보기 방식';

    const viewSelect = document.createElement('select');
    viewSelect.id = 'photoViewSelect';
    viewSelect.className = 'photo-view-select';
    viewSelect.setAttribute('aria-label', '사진첩 보기 방식');

    [
      ['detail', '사진 보기'],
      ['list', '목록'],
      ['grid', '사진만']
    ].forEach(([value, label]) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      viewSelect.append(option);
    });

    viewSelect.value = photoMode;

    viewSelect.addEventListener('change', () => {
      photoMode = viewSelect.value;
      renderPhotos(photoItems);
    });

    toolbar.append(viewLabel, viewSelect);

    // 사진 업로드 영역
    const uploadArea = document.createElement('div');
    uploadArea.className = 'photo-upload-area';

    const uploadDescription = document.createElement('p');
    uploadDescription.textContent =
      '우리의 새로운 추억을 사진첩에 추가해 봐.';

    const uploadButton = document.createElement('button');
    uploadButton.type = 'button';
    uploadButton.id = 'photoUploadButton';
    uploadButton.dataset.photoAction = 'upload';
    uploadButton.textContent = '＋ 사진 추가';

    uploadButton.addEventListener('click', () => {
      if (!canEdit()) return;
      photoInput.click();
    });

    uploadArea.append(uploadDescription, uploadButton);

    const view = document.createElement('div');
    view.id = 'photoView';

    gallery.replaceChildren(toolbar, uploadArea, view);

    gallery._photoButtons = {
      viewSelect,
      uploadButton
    };
  }

  // ==========================================
  // 3. IndexedDB - 기존 데이터 이전용
  // ==========================================

  let database;

  function db() {
    if (!database) {
      database = new Promise((resolve, reject) => {
        const req = indexedDB.open('winter-surprise-v1', 1);

        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains('content')) {
            req.result.createObjectStore('content');
          }
        };

        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }).catch(error => {
        database = null;
        throw error;
      });
    }

    return database;
  }

  async function readLocal(key) {
    const d = await db();

    return new Promise((resolve, reject) => {
      const req = d.transaction('content', 'readonly')
        .objectStore('content')
        .get(key);

      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  // ==========================================
  // 4. Supabase 데이터 읽기 / 저장
  // ==========================================

  function canEdit() {
    return isAdmin && !isLocked;
  }

  async function read(key) {
    const { data, error } = await supabase
      .from('site_content')
      .select('value')
      .eq('key', key)
      .maybeSingle();

    if (error) throw error;
    if (data) return data.value;

    return await readLocal(key);
  }

  async function write(key, value) {
    if (!canEdit()) {
      throw new Error('편집 권한이 없어요. PIN 인증과 잠금 상태를 확인해 주세요.');
    }

    const { error } = await supabase
      .from('site_content')
      .upsert(
        { key, value },
        { onConflict: 'key' }
      );

    if (error) throw error;
  }

  function fail(error, target = status) {
    console.error(error);

    const output = target || status;
    if (!output) return;

    output.textContent = error?.message
      ? `오류: ${error.message}`
      : '저장 중 문제가 발생했어요.';
  }

  // ==========================================
  // 5. 전역 잠금 상태
  // ==========================================

  function setLockState(locked) {
    isLocked = !!locked;

    const editable = canEdit();

    $('lockButton').textContent = !isAdmin
      ? '🔐 PIN으로 편집하기'
      : isLocked
        ? '🔒 편집 잠금 해제'
        : '🔓 편집 잠금';

    $('content').readOnly = !editable;
    $('save').disabled = !editable;
    $('photoInput').disabled = !editable;

    const gallery = $('gallery');

    if (gallery) {
      gallery.querySelectorAll('[data-photo-action]').forEach(button => {
        button.disabled = !editable;
      });
    }

    const uploadButton = $('gallery').querySelector('#photoUploadButton');
    if (uploadButton) uploadButton.disabled = !editable;

    $('treeStatus').textContent = editable
      ? '🔓 편집할 수 있어요. 장식을 드래그해서 위치를 바꿔봐.'
      : isLocked
        ? '🔒 편집이 잠겨 있어요. 장식과 내용을 읽을 수만 있어요.'
        : '🔐 PIN 인증 후 편집할 수 있어요.';

    const pinStateText = $('pinStateText');

    if (pinStateText) {
      if (!isAdmin) {
        pinStateText.textContent = '🔒 인증되지 않음';
        pinStateText.style.color = '#a93135';
      } else if (isLocked) {
        pinStateText.textContent = '🔐 편집 잠금 상태';
        pinStateText.style.color = '#a93135';
      } else {
        pinStateText.textContent = '🔓 편집 가능';
        pinStateText.style.color = '#287a50';
      }
    }

    if (current === 'photos' && modal.open) {
      renderPhotos(photoItems);
    }
  }

  async function loadLockState() {
    const { data, error } = await supabase
      .from('site_settings')
      .select('is_locked')
      .eq('id', 1)
      .single();

    if (error) throw error;
    setLockState(data.is_locked);
  }

  async function changeGlobalLock(locked) {
    if (!isAdmin) {
      throw new Error('관리자 인증이 필요해요.');
    }

    const { error } = await supabase
      .from('site_settings')
      .update({ is_locked: locked })
      .eq('id', 1);

    if (error) throw error;
    setLockState(locked);
  }

  // ==========================================
  // 6. PIN 인증
  // ==========================================

  function openPinDialog() {
    $('pinInput').value = '';
    $('pinStatus').textContent = '';

    $('pinTitle').textContent = !isAdmin
      ? '🔐 PIN 인증'
      : isLocked
        ? '🔓 편집 잠금 해제'
        : '🔐 편집 잠금';

    $('pinDialog').showModal();
    $('pinInput').focus();
  }

  $('lockButton').addEventListener('click', openPinDialog);

  $('closePin').addEventListener('click', () => {
    $('pinDialog').close();
  });

  $('pinForm').addEventListener('submit', async e => {
    e.preventDefault();

    const enteredPin = $('pinInput').value;

    if (!/^\d{4}$/.test(enteredPin)) {
      $('pinStatus').textContent = '4자리 숫자를 입력해 주세요.';
      return;
    }

    const submitButton = $('pinForm').querySelector('[type="submit"]');
    if (submitButton) submitButton.disabled = true;

    $('pinStatus').textContent = '인증 중이에요...';

    try {
      const wasAdmin = isAdmin;

      const { data, error } = await supabase.functions.invoke(
        'verify-pin',
        { body: { pin: enteredPin } }
      );

      if (error) throw error;

      if (!data?.session?.access_token || !data?.session?.refresh_token) {
        throw new Error('인증 서버에서 세션을 받지 못했어요.');
      }

      const { data: sessionData, error: sessionError } =
        await supabase.auth.setSession({
          access_token: data.session.access_token,
          refresh_token: data.session.refresh_token
        });

      if (sessionError) throw sessionError;

      const verifiedSession = sessionData?.session;

      if (verifiedSession?.user?.id !== ADMIN_UID) {
        isAdmin = false;
        await supabase.auth.signOut();
        throw new Error('관리자 계정이 아닌 세션이 반환되었어요.');
      }

      isAdmin = true;
      await loadLockState();

      if (wasAdmin && !isLocked) {
        await changeGlobalLock(true);
      } else if (isLocked) {
        await changeGlobalLock(false);
      }

      $('pinDialog').close();

      if (!isLocked) {
        await migrateLegacyData();
      }

      setLockState(isLocked);

    } catch (error) {
      console.error(error);

      $('pinStatus').textContent =
        error.message || 'PIN 인증에 실패했어요. 다시 확인해 주세요.';

      $('pinInput').value = '';
      $('pinInput').focus();

    } finally {
      if (submitButton) submitButton.disabled = false;
    }
  });

  // ==========================================
  // 7. 기존 IndexedDB 데이터 이전
  // ==========================================

  async function uploadPhotoDataUrl(dataUrl, index) {
    const response = await fetch(dataUrl);
    const blob = await response.blob();

    const extension = blob.type.split('/')[1] || 'jpg';
    const path = `photos/${Date.now()}-${index}-${crypto.randomUUID()}.${extension}`;

    const { error } = await supabase.storage
      .from(PHOTO_BUCKET)
      .upload(path, blob, {
        contentType: blob.type,
        upsert: false
      });

    if (error) throw error;

    const { data } = supabase.storage
      .from(PHOTO_BUCKET)
      .getPublicUrl(path);

    return { path, url: data.publicUrl };
  }

  async function migrateLegacyData() {
    if (!canEdit()) return;

    const keys = [
      'letter',
      'wish',
      'memory',
      'question',
      'music',
      'ornamentPositions',
      'photos'
    ];

    try {
      for (const key of keys) {
        const { data, error } = await supabase
          .from('site_content')
          .select('key')
          .eq('key', key)
          .maybeSingle();

        if (error) throw error;
        if (data) continue;

        const localValue = await readLocal(key);
        if (localValue === undefined) continue;

        let value = localValue;

        if (key === 'photos' && Array.isArray(localValue)) {
          value = [];

          for (let i = 0; i < localValue.length; i++) {
            const photo = localValue[i];

            if (typeof photo === 'string' && photo.startsWith('data:')) {
              const uploaded = await uploadPhotoDataUrl(photo, i);

              value.push({
                ...uploaded,
                id: `legacy-${Date.now()}-${i}`,
                date: '',
                event: 'OUR MOMENTS',
                title: `추억 사진 ${i + 1}`,
                description: ''
              });
            } else {
              value.push(normalizePhoto(photo, i));
            }
          }
        }

        await write(key, value);
      }

      console.log('기존 브라우저 데이터 이전 확인 완료');

    } catch (error) {
      console.error('데이터 이전 오류:', error);

      $('treeStatus').textContent =
        '기존 데이터 이전 중 문제가 발생했어요. 콘솔을 확인해 주세요.';
    }
  }

  // ==========================================
  // 8. 실시간 동기화
  // ==========================================

  function startRealtime() {
    if (realtimeChannel) {
      supabase.removeChannel(realtimeChannel);
    }

    realtimeChannel = supabase
      .channel('winter-surprise-sync')
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'site_settings',
          filter: 'id=eq.1'
        },
        payload => setLockState(payload.new.is_locked)
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'site_content'
        },
        async () => {
          if (refreshing) return;

          refreshing = true;

          try {
            await refreshCurrentContent();
          } catch (error) {
            console.error('동기화 오류:', error);
          } finally {
            refreshing = false;
          }
        }
      )
      .subscribe();
  }

  async function refreshCurrentContent() {
    if (current && modal.open) {
      const key = current;
      const value = await read(key);

      if (current !== key || !modal.open) return;

      if (key === 'photos') {
        renderPhotos(value || []);
      } else {
        $('content').value = value || '';
      }
    }

    if (screen && !screen.hidden) {
      await loadPositions();
    }
  }

  // ==========================================
  // 9. 봉투와 트리 애니메이션
  // ==========================================

  const previewTree = treeArt.cloneNode(true);
  previewTree.removeAttribute('class');
  previewTree.setAttribute('aria-hidden', 'true');
  envelope.querySelector('.card-tree').replaceChildren(previewTree);

  function progress(p) {
    p = Math.max(0, Math.min(1, p));
    envelope.style.setProperty('--lift', `${p * 140}px`);
    envelope.style.setProperty('--flap', `${1 - p * 2}`);
    envelope.style.setProperty('--reveal', `${Math.min(1, p * 2)}`);
  }

  function showTree() {
    document.body.classList.add('tree-open');
    intro.hidden = true;
    screen.hidden = false;
    loadPositions();
  }

  function expandCard() {
    const card = envelope.querySelector('.envelope-card');
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (!card || reduced || !Element.prototype.animate) {
      showTree();
      return;
    }

    window.scrollTo(0, 0);

    const cardRect = card.getBoundingClientRect();
    const startRect = previewTree.getBoundingClientRect();

    screen.style.animation = 'none';
    screen.style.visibility = 'hidden';
    intro.hidden = true;
    screen.hidden = false;
    document.body.classList.add('tree-open');

    const endRect = treeArt.getBoundingClientRect();

    document.body.classList.remove('tree-open');
    screen.hidden = true;
    screen.style.visibility = '';
    intro.hidden = false;

    const background = document.createElement('div');
    const flyingTree = treeArt.cloneNode(true);

    background.className = 'expanding-card';
    background.setAttribute('aria-hidden', 'true');

    flyingTree.removeAttribute('class');
    flyingTree.classList.add('flying-tree');
    flyingTree.setAttribute('aria-hidden', 'true');

    Object.assign(background.style, {
      left: `${cardRect.left}px`,
      top: `${cardRect.top}px`,
      width: `${cardRect.width}px`,
      height: `${cardRect.height}px`
    });

    Object.assign(flyingTree.style, {
      left: `${startRect.left}px`,
      top: `${startRect.top}px`,
      width: `${startRect.width}px`,
      height: `${startRect.height}px`
    });

    document.body.append(background, flyingTree);

    const options = {
      duration: 850,
      easing: 'cubic-bezier(.65, 0, .2, 1)',
      fill: 'forwards'
    };

    const backdropMotion = background.animate([
      {
        left: `${cardRect.left}px`,
        top: `${cardRect.top}px`,
        width: `${cardRect.width}px`,
        height: `${cardRect.height}px`,
        borderRadius: '8px'
      },
      {
        left: '0px',
        top: '0px',
        width: '100vw',
        height: '100vh',
        borderRadius: '0px'
      }
    ], options);

    const treeMotion = flyingTree.animate([
      {
        left: `${startRect.left}px`,
        top: `${startRect.top}px`,
        width: `${startRect.width}px`,
        height: `${startRect.height}px`
      },
      {
        left: `${endRect.left}px`,
        top: `${endRect.top}px`,
        width: `${endRect.width}px`,
        height: `${endRect.height}px`
      }
    ], options);

    let completed = false;

    function complete() {
      if (completed) return;
      completed = true;

      document.body.classList.add('tree-open');
      intro.hidden = true;
      screen.hidden = false;

      const items = [...screen.children].filter(el => el !== tree);
      items.push(...tree.querySelectorAll('.ornament'));

      items.filter(el => !el.hidden).forEach(el => {
        el.animate(
          [{ opacity: 0 }, { opacity: 1 }],
          { duration: 500, easing: 'ease-out' }
        );
      });

      background.remove();
      flyingTree.remove();
      loadPositions();
    }

    Promise.all([
      backdropMotion.finished,
      treeMotion.finished
    ]).then(complete, complete);
  }

  envelope.addEventListener('pointerdown', e => {
    if (opening || pointer !== null || (e.pointerType === 'mouse' && e.button !== 0)) return;

    pointer = e.pointerId;
    startY = e.clientY;
    distance = 0;

    envelope.classList.remove('settling');
    envelope.classList.add('dragging');
    envelope.setPointerCapture(pointer);
  });

  envelope.addEventListener('pointermove', e => {
    if (e.pointerId !== pointer || opening) return;

    distance = Math.max(0, startY - e.clientY);
    progress(distance / 120);
  });

  function finishEnvelope(e, cancelled = false) {
    if (e.pointerId !== pointer) return;

    if (!cancelled) {
      distance = Math.max(0, startY - e.clientY);
    }

    pointer = null;

    envelope.classList.remove('dragging');
    envelope.classList.add('settling');

    if (!cancelled && distance >= 85) {
      opening = true;
      progress(1);

      setTimeout(
        expandCard,
        matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 460
      );
    } else {
      progress(0);
    }

    if (envelope.hasPointerCapture(e.pointerId)) {
      envelope.releasePointerCapture(e.pointerId);
    }
  }

  envelope.addEventListener('pointerup', e => finishEnvelope(e));
  envelope.addEventListener('pointercancel', e => finishEnvelope(e, true));
  envelope.addEventListener('lostpointercapture', e => finishEnvelope(e, true));

  // ==========================================
  // 10. 기본 장식 위치 조정
  // ==========================================

  function ornamentKey(button) {
    return button.dataset.panel ? `default:${button.dataset.panel}` : '';
  }

  function applyPosition(button) {
    const position = positions[ornamentKey(button)];

    if (position && Number.isFinite(position.x) && Number.isFinite(position.y)) {
      button.style.left = `${position.x}%`;
      button.style.top = `${position.y}%`;
    }
  }

  function moveOrnament(button, clientX, clientY, offsetX, offsetY) {
    const r = tree.getBoundingClientRect();

    const x = Math.max(
      0,
      Math.min(100, ((clientX - offsetX - r.left) / r.width) * 100)
    );

    const y = Math.max(
      0,
      Math.min(100, ((clientY - offsetY - r.top) / r.height) * 100)
    );

    button.style.left = `${x}%`;
    button.style.top = `${y}%`;

    return { x, y };
  }

  tree.addEventListener('pointerdown', e => {
    if (!canEdit()) return;

    const button = e.target.closest('.ornament');

    if (!button || !tree.contains(button) || !positionsLoaded || positionBusy || ornamentDrag) return;
    if (!button.dataset.panel) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    const r = button.getBoundingClientRect();

    ornamentDrag = {
      button,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      offsetX: e.clientX - (r.left + r.width / 2),
      offsetY: e.clientY - (r.top + r.height / 2),
      oldLeft: button.style.left,
      oldTop: button.style.top,
      moved: false,
      position: null
    };

    button.setPointerCapture(e.pointerId);
  });

  tree.addEventListener('pointermove', e => {
    if (e.pointerType !== 'touch') {
      tree.querySelectorAll('.ornament').forEach(button => {
        const r = button.getBoundingClientRect();

        button.classList.toggle(
          'near',
          Math.hypot(
            e.clientX - r.left - r.width / 2,
            e.clientY - r.top - r.height / 2
          ) < 75
        );
      });
    }

    if (!ornamentDrag || e.pointerId !== ornamentDrag.pointerId) return;

    const dragDistance = Math.hypot(
      e.clientX - ornamentDrag.startX,
      e.clientY - ornamentDrag.startY
    );

    if (dragDistance > 6 || ornamentDrag.moved) {
      ornamentDrag.moved = true;
      ornamentDrag.button.classList.add('dragging-ornament');

      ornamentDrag.position = moveOrnament(
        ornamentDrag.button,
        e.clientX,
        e.clientY,
        ornamentDrag.offsetX,
        ornamentDrag.offsetY
      );
    }
  });

  tree.addEventListener('pointerleave', () => {
    tree.querySelectorAll('.ornament').forEach(button => {
      button.classList.remove('near');
    });
  });

  async function finishOrnament(e, cancelled = false) {
    if (!ornamentDrag || e.pointerId !== ornamentDrag.pointerId) return;

    const drag = ornamentDrag;
    ornamentDrag = null;

    drag.button.classList.remove('dragging-ornament');

    if (drag.button.hasPointerCapture(e.pointerId)) {
      drag.button.releasePointerCapture(e.pointerId);
    }

    if (!drag.moved) return;

    suppressButton = drag.button;

    setTimeout(() => {
      if (suppressButton === drag.button) suppressButton = null;
    }, 500);

    if (cancelled || !drag.position) {
      drag.button.style.left = drag.oldLeft;
      drag.button.style.top = drag.oldTop;
      return;
    }

    const next = {
      ...positions,
      [ornamentKey(drag.button)]: drag.position
    };

    positionBusy = true;

    try {
      await write('ornamentPositions', next);
      positions = next;
      $('treeStatus').textContent = '장식 위치를 저장했어요.';
    } catch (error) {
      drag.button.style.left = drag.oldLeft;
      drag.button.style.top = drag.oldTop;
      fail(error, $('treeStatus'));
    } finally {
      positionBusy = false;
    }
  }

  tree.addEventListener('pointerup', e => finishOrnament(e));
  tree.addEventListener('pointercancel', e => finishOrnament(e, true));
  tree.addEventListener('lostpointercapture', e => finishOrnament(e, true));

  tree.addEventListener('click', e => {
    const button = e.target.closest('.ornament');

    if (button && button === suppressButton) {
      e.preventDefault();
      e.stopPropagation();
      suppressButton = null;
    }
  }, true);

  // ==========================================
  // 11. 사진 데이터 정리
  // ==========================================

  function normalizePhoto(photo, index) {
    if (typeof photo === 'string') {
      return {
        id: `legacy-${index}`,
        path: null,
        url: photo,
        date: '',
        event: 'OUR MOMENTS',
        title: `추억 사진 ${index + 1}`,
        description: ''
      };
    }

    photo = photo || {};

    return {
      id: photo.id || `photo-${index}`,
      path: photo.path || null,
      url: photo.url || '',
      date: photo.date || '',
      event: photo.event || 'OUR MOMENTS',
      title: photo.title || `추억 사진 ${index + 1}`,
      description: photo.description || ''
    };
  }

  // ==========================================
  // 12. 사진첩 렌더링
  // ==========================================

  function renderPhotos(photos) {
    const gallery = $('gallery');

    photoItems = Array.isArray(photos)
      ? photos.map(normalizePhoto)
      : [];

    if (photoIndex >= photoItems.length) {
      photoIndex = Math.max(0, photoItems.length - 1);
    }

    const view = $('photoView');
    if (!view) return;

    const buttons = gallery._photoButtons;

    if (buttons.viewSelect) {
      buttons.viewSelect.value = photoMode;
    }

    buttons.uploadButton.disabled = !canEdit();

    view.replaceChildren();

    if (photoItems.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'photo-empty';
      empty.textContent = '아직 사진이 없어요.';
      view.append(empty);
      return;
    }

    if (photoMode === 'detail') {
      renderPhotoDetail(view);
    } else if (photoMode === 'list') {
      renderPhotoList(view);
    } else {
      renderPhotoGrid(view);
    }
  }

  function renderPhotoDetail(view) {
    const photo = photoItems[photoIndex];

    const container = document.createElement('div');
    container.className = 'photo-detail album-shell';

    const meta = document.createElement('div');
    meta.className = 'album-meta';

    const date = document.createElement('div');
    date.className = 'album-meta-date';
    date.textContent = photo.date || '날짜 미정';

    const event = document.createElement('div');
    event.className = 'album-meta-event';
    event.textContent = photo.event || 'OUR MOMENTS';

    meta.append(date, event);

    const frame = document.createElement('div');
    frame.className = 'album-frame';

    const img = document.createElement('img');
    img.className = 'photo-detail-image';
    img.src = photo.url;
    img.alt = photo.title;

    frame.append(img);

    const caption = document.createElement('div');
    caption.className = 'album-caption';

    const title = document.createElement('div');
    title.className = 'photo-detail-title';
    title.textContent = photo.title;

    const description = document.createElement('div');
    description.className = 'photo-detail-description';
    description.textContent = photo.description || '';

    caption.append(title, description);

    const nav = document.createElement('div');
    nav.className = 'photo-nav';

    const previous = document.createElement('button');
    previous.type = 'button';
    previous.textContent = '‹';
    previous.disabled = photoIndex === 0;

    previous.addEventListener('click', () => {
      if (photoIndex > 0) {
        photoIndex--;
        renderPhotos(photoItems);
      }
    });

    const counter = document.createElement('span');
    counter.className = 'photo-counter';
    counter.textContent = `${photoIndex + 1} / ${photoItems.length}`;

    const next = document.createElement('button');
    next.type = 'button';
    next.textContent = '›';
    next.disabled = photoIndex === photoItems.length - 1;

    next.addEventListener('click', () => {
      if (photoIndex < photoItems.length - 1) {
        photoIndex++;
        renderPhotos(photoItems);
      }
    });

    nav.append(previous, counter, next);
    container.append(meta, frame, caption, nav);

    if (canEdit()) {
      const actions = document.createElement('div');
      actions.className = 'photo-actions';

      const editButton = document.createElement('button');
      editButton.type = 'button';
      editButton.textContent = '사진 정보 수정';
      editButton.dataset.photoAction = 'edit';

      editButton.addEventListener('click', () => {
        renderPhotoEditor(container, photo);
      });

      const deleteButton = document.createElement('button');
      deleteButton.type = 'button';
      deleteButton.textContent = '사진 삭제';
      deleteButton.dataset.photoAction = 'delete';

      deleteButton.addEventListener('click', () => {
        deletePhoto(photo);
      });

      actions.append(editButton, deleteButton);
      container.append(actions);
    }

    view.append(container);
  }

  function renderPhotoEditor(container, photo) {
    if (!canEdit()) return;

    const editor = document.createElement('div');
    editor.className = 'photo-editor';

    const dateInput = document.createElement('input');
    dateInput.type = 'date';
    dateInput.value = /^\d{4}-\d{2}-\d{2}$/.test(photo.date)
      ? photo.date
      : '';
    dateInput.setAttribute('aria-label', '사진 날짜');

    const eventInput = document.createElement('input');
    eventInput.type = 'text';
    eventInput.maxLength = 100;
    eventInput.placeholder = '이벤트 이름';
    eventInput.value = photo.event || '';

    const titleInput = document.createElement('input');
    titleInput.type = 'text';
    titleInput.maxLength = 100;
    titleInput.placeholder = '사진 제목';
    titleInput.value = photo.title;

    const descriptionInput = document.createElement('textarea');
    descriptionInput.maxLength = 2000;
    descriptionInput.placeholder = '이 사진에 대한 이야기를 적어줘.';
    descriptionInput.value = photo.description;

    const saveButton = document.createElement('button');
    saveButton.type = 'button';
    saveButton.textContent = '저장';

    const cancelButton = document.createElement('button');
    cancelButton.type = 'button';
    cancelButton.textContent = '취소';

    saveButton.addEventListener('click', async () => {
      if (!canEdit()) return;

      const title = titleInput.value.trim();

      if (!title) {
        alert('사진 제목을 입력해 주세요.');
        return;
      }

      const next = photoItems.map(item =>
        item.id === photo.id
          ? {
              ...item,
              date: dateInput.value,
              event: eventInput.value.trim() || 'OUR MOMENTS',
              title,
              description: descriptionInput.value.trim()
            }
          : item
      );

      saveButton.disabled = true;

      try {
        await write('photos', next);
        photoItems = next;
        renderPhotos(next);
        status.textContent = '사진 정보를 저장했어요.';
      } catch (error) {
        fail(error);
        saveButton.disabled = false;
      }
    });

    cancelButton.addEventListener('click', () => {
      renderPhotos(photoItems);
    });

    editor.append(
      dateInput,
      eventInput,
      titleInput,
      descriptionInput,
      saveButton,
      cancelButton
    );

    container.append(editor);
  }

  function renderPhotoList(view) {
    const list = document.createElement('div');
    list.className = 'photo-list';

    photoItems.forEach((photo, index) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'photo-list-item';

      const img = document.createElement('img');
      img.src = photo.url;
      img.alt = photo.title;

      const info = document.createElement('div');
      info.className = 'photo-list-info';

      const meta = document.createElement('div');
      meta.className = 'photo-list-meta';
      meta.textContent =
        `${photo.date || '날짜 미정'} · ${photo.event || 'OUR MOMENTS'}`;

      const title = document.createElement('div');
      title.className = 'photo-list-title';
      title.textContent = photo.title;

      const description = document.createElement('div');
      description.className = 'photo-list-description';
      description.textContent = photo.description || '설명이 없어요.';

      info.append(meta, title, description);

      const arrow = document.createElement('span');
      arrow.textContent = '›';

      item.append(img, info, arrow);

      item.addEventListener('click', () => {
        photoIndex = index;
        photoMode = 'detail';
        renderPhotos(photoItems);
      });

      list.append(item);
    });

    view.append(list);
  }

  function renderPhotoGrid(view) {
    const grid = document.createElement('div');
    grid.className = 'photo-grid';

    photoItems.forEach((photo, index) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'photo-grid-item';

      const img = document.createElement('img');
      img.src = photo.url;
      img.alt = photo.title;
      img.loading = 'lazy';

      item.append(img);

      item.addEventListener('click', () => {
        photoIndex = index;
        photoMode = 'detail';
        renderPhotos(photoItems);
      });

      grid.append(item);
    });

    view.append(grid);
  }

  // ==========================================
  // 13. 사진 업로드 / 삭제
  // ==========================================

  async function uploadPhoto(file) {
    const extension = file.name.split('.').pop() || 'jpg';
    const path = `photos/${Date.now()}-${crypto.randomUUID()}.${extension}`;

    const { error } = await supabase.storage
      .from(PHOTO_BUCKET)
      .upload(path, file, {
        contentType: file.type,
        upsert: false
      });

    if (error) throw error;

    const { data } = supabase.storage
      .from(PHOTO_BUCKET)
      .getPublicUrl(path);

    const now = new Date();

    const localDate = [
      now.getFullYear(),
      String(now.getMonth() + 1).padStart(2, '0'),
      String(now.getDate()).padStart(2, '0')
    ].join('-');

    return {
      id: crypto.randomUUID(),
      path,
      url: data.publicUrl,
      date: localDate,
      event: 'OUR MOMENTS',
      title: file.name.replace(/\.[^.]+$/, ''),
      description: ''
    };
  }

  async function deletePhoto(photo) {
    if (!canEdit()) return;
    if (!confirm('이 사진을 삭제할까요?')) return;

    const next = photoItems.filter(item => item.id !== photo.id);

    try {
      await write('photos', next);

      photoItems = next;
      photoIndex = Math.min(photoIndex, Math.max(0, next.length - 1));
      renderPhotos(next);

      if (photo.path) {
        const { error } = await supabase.storage
          .from(PHOTO_BUCKET)
          .remove([photo.path]);

        if (error) {
          console.error('Storage 파일 삭제 실패:', error);
          status.textContent =
            '사진 목록에서는 삭제했지만 서버 파일 정리는 실패했어요.';
          return;
        }
      }

      status.textContent = '사진을 삭제했어요.';

    } catch (error) {
      fail(error);
    }
  }

  $('photoInput').addEventListener('change', async e => {
    if (!canEdit()) {
      e.target.value = '';
      return;
    }

    const files = [...e.target.files];

    if (!files.length) return;

    if (files.some(file => !file.type.startsWith('image/'))) {
      status.textContent = '이미지 파일만 선택해 주세요.';
      e.target.value = '';
      return;
    }

    const uploadedPaths = [];

    try {
      status.textContent = '사진을 서버에 저장하는 중이에요...';

      const saved = (await read('photos')) || [];
      const added = [];

      for (const file of files) {
        const photo = await uploadPhoto(file);
        added.push(photo);
        uploadedPaths.push(photo.path);
      }

      const next = [...saved.map(normalizePhoto), ...added];

      await write('photos', next);

      photoItems = next;
      photoIndex = Math.max(0, next.length - added.length);
      photoMode = 'detail';

      if (current === 'photos' && modal.open) {
        renderPhotos(next);
      }

      status.textContent = `사진 ${files.length}장을 저장했어요.`;

    } catch (error) {
      if (uploadedPaths.length) {
        await supabase.storage
          .from(PHOTO_BUCKET)
          .remove(uploadedPaths);
      }

      fail(error);

    } finally {
      e.target.value = '';
    }
  });

  // ==========================================
  // 14. 기본 장식 클릭 및 콘텐츠 표시
  // ==========================================

  $('close').addEventListener('click', () => modal.close());

  tree.querySelectorAll('[data-panel]').forEach(button => {
    button.addEventListener('click', async () => {
      current = button.dataset.panel;

      const key = current;
      const item = config[key];

      $('modalTitle').textContent = item[0];
      $('description').textContent = item[1];
      status.textContent = '';

      $('photoPanel').hidden = key !== 'photos';
      $('textPanel').hidden = key === 'photos';

      $('content').value = '';
      $('content').placeholder = item[2] || '';

      modal.showModal();

      try {
        const data = await read(key);

        if (!modal.open || current !== key) return;

        if (key === 'photos') {
          photoIndex = 0;
          photoMode = 'detail';
          renderPhotos(data || []);
        } else {
          $('content').value = data || '';
        }

      } catch (error) {
        fail(error);
      }
    });
  });

  // ==========================================
  // 15. 텍스트 콘텐츠 저장
  // ==========================================

  $('save').addEventListener('click', async () => {
    if (!canEdit()) return;

    const key = current;
    const value = $('content').value;

    try {
      await write(key, value);

      if (current === key && modal.open) {
        status.textContent = '모든 기기에 저장했어요.';
      }

    } catch (error) {
      fail(error);
    }
  });

  // ==========================================
  // 16. 기본 장식 위치 저장 및 적용
  // ==========================================

  function ornamentKey(button) {
    return button.dataset.panel ? `default:${button.dataset.panel}` : '';
  }

  function applyPosition(button) {
    const key = ornamentKey(button);
    const position = positions[key];

    if (position && Number.isFinite(position.x) && Number.isFinite(position.y)) {
      button.style.left = `${position.x}%`;
      button.style.top = `${position.y}%`;
    }
  }

  function moveOrnament(button, clientX, clientY, offsetX, offsetY) {
    const r = tree.getBoundingClientRect();

    const x = Math.max(
      0,
      Math.min(100, ((clientX - offsetX - r.left) / r.width) * 100)
    );

    const y = Math.max(
      0,
      Math.min(100, ((clientY - offsetY - r.top) / r.height) * 100)
    );

    button.style.left = `${x}%`;
    button.style.top = `${y}%`;

    return { x, y };
  }

  tree.addEventListener('pointerdown', e => {
    if (!canEdit()) return;

    const button = e.target.closest('.ornament');

    if (!button || !tree.contains(button) || !button.dataset.panel) return;
    if (!positionsLoaded || positionBusy || ornamentDrag) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    const r = button.getBoundingClientRect();

    ornamentDrag = {
      button,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      offsetX: e.clientX - (r.left + r.width / 2),
      offsetY: e.clientY - (r.top + r.height / 2),
      oldLeft: button.style.left,
      oldTop: button.style.top,
      moved: false,
      position: null
    };

    button.setPointerCapture(e.pointerId);
  });

  tree.addEventListener('pointermove', e => {
    if (e.pointerType !== 'touch') {
      tree.querySelectorAll('.ornament').forEach(button => {
        const r = button.getBoundingClientRect();

        button.classList.toggle(
          'near',
          Math.hypot(
            e.clientX - r.left - r.width / 2,
            e.clientY - r.top - r.height / 2
          ) < 75
        );
      });
    }

    if (!ornamentDrag || e.pointerId !== ornamentDrag.pointerId) return;

    const dragDistance = Math.hypot(
      e.clientX - ornamentDrag.startX,
      e.clientY - ornamentDrag.startY
    );

    if (dragDistance > 6 || ornamentDrag.moved) {
      ornamentDrag.moved = true;
      ornamentDrag.button.classList.add('dragging-ornament');

      ornamentDrag.position = moveOrnament(
        ornamentDrag.button,
        e.clientX,
        e.clientY,
        ornamentDrag.offsetX,
        ornamentDrag.offsetY
      );
    }
  });

  tree.addEventListener('pointerleave', () => {
    tree.querySelectorAll('.ornament').forEach(button => {
      button.classList.remove('near');
    });
  });

  async function finishOrnament(e, cancelled = false) {
    if (!ornamentDrag || e.pointerId !== ornamentDrag.pointerId) return;

    const drag = ornamentDrag;
    ornamentDrag = null;

    drag.button.classList.remove('dragging-ornament');

    if (drag.button.hasPointerCapture(e.pointerId)) {
      drag.button.releasePointerCapture(e.pointerId);
    }

    if (!drag.moved) return;

    suppressButton = drag.button;

    setTimeout(() => {
      if (suppressButton === drag.button) suppressButton = null;
    }, 500);

    if (cancelled || !drag.position) {
      drag.button.style.left = drag.oldLeft;
      drag.button.style.top = drag.oldTop;
      return;
    }

    const key = ornamentKey(drag.button);
    const next = {
      ...positions,
      [key]: drag.position
    };

    positionBusy = true;

    try {
      await write('ornamentPositions', next);
      positions = next;
      $('treeStatus').textContent = '장식 위치를 저장했어요.';
    } catch (error) {
      drag.button.style.left = drag.oldLeft;
      drag.button.style.top = drag.oldTop;
      fail(error, $('treeStatus'));
    } finally {
      positionBusy = false;
    }
  }

  tree.addEventListener('pointerup', e => finishOrnament(e));
  tree.addEventListener('pointercancel', e => finishOrnament(e, true));
  tree.addEventListener('lostpointercapture', e => finishOrnament(e, true));

  tree.addEventListener('click', e => {
    const button = e.target.closest('.ornament');

    if (button && button === suppressButton) {
      e.preventDefault();
      e.stopPropagation();
      suppressButton = null;
    }
  }, true);

  // ==========================================
  // 17. 인증 상태 변경 감지
  // ==========================================

  supabase.auth.onAuthStateChange((event, session) => {
    isAdmin = session?.user?.id === ADMIN_UID;

    setLockState(isLocked);

    if (session && !isAdmin) {
      queueMicrotask(() => {
        supabase.auth.signOut().catch(console.error);
      });
    }

    if (event === 'SIGNED_OUT') {
      isAdmin = false;
      setLockState(isLocked);
    }
  });

  // ==========================================
  // 18. 초기 실행 및 기본 장식 위치 불러오기
  // ==========================================

  async function loadPositions() {
    try {
      const savedPositions = await read('ornamentPositions');

      positions = savedPositions && typeof savedPositions === 'object'
        ? savedPositions
        : {};

      tree.querySelectorAll('[data-panel]').forEach(applyPosition);

      positionsLoaded = true;
      setLockState(isLocked);
    } catch (error) {
      fail(error, $('treeStatus'));
    }
  }

  async function initialize() {
    try {
      setupPhotoUI();

      const { data, error } = await supabase.auth.getSession();

      if (error) throw error;

      isAdmin = data.session?.user?.id === ADMIN_UID;

      if (data.session && !isAdmin) {
        await supabase.auth.signOut();
      }

      await loadLockState();
      startRealtime();

      console.log('Supabase 연결 및 초기화 완료');

    } catch (error) {
      console.error('초기화 오류:', error);

      $('treeStatus').textContent =
        '서버에 연결할 수 없어요. Supabase 설정을 확인해 주세요.';

      setLockState(true);
    }
  }

  // 봉투 전환이 완료되면 기본 장식의 저장 위치를 불러와요.
  const originalShowTree = showTree;
  showTree = function () {
    document.body.classList.add('tree-open');
    intro.hidden = true;
    screen.hidden = false;
    loadPositions();
  };

  initialize();
})();