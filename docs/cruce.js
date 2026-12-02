  (() => {
    const $ = id => document.getElementById(id);
    const viewer = $('viewer');
    const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const views = [...document.querySelectorAll('[data-view]')];
    const units = [...document.querySelectorAll('[data-unit]')];
    const steps = [...document.querySelectorAll('.sequence li')];
    const labels = {R:'Rojo', Y:'Amarillo', G:'Verde', N:'Apagado'};
    const tones = {R:'red', Y:'yellow', G:'green', N:'dark'};
    let state = newSimulation();
    let playing = false;
    let world;

    function setText(id, text) {
      const node = $(id);
      if (node.textContent !== text) node.textContent = text;
    }

    function sync() {
      const crossing = currentCrossing(state);
      const [duration, , , phase] = PHASES[crossing.phase];
      const [a, b] = lamps(crossing);
      const active = isPriority(crossing.phase);
      const unit = currentUnit(state);
      const passed = unit.position - unit.length / 2 > CROSSING_BY_ID[state.crossing].x - LINE;
      const seconds = Math.floor(state.time + 1e-8);
      setText('clock', `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`);
      setText('countdown', `Quedan ${Math.ceil(duration - crossing.elapsed - 1e-8)} s`);
      setText('phase', phase);
      const progress = $('phaseTime');
      if (progress.max !== duration) progress.max = duration;
      progress.value = Math.max(0, duration - crossing.elapsed);
      for (const [lane, color] of [['A', a], ['B', b]]) {
        $(`signal${lane}`).dataset.light = color;
        $(`tag${lane}`).dataset.tone = tones[color];
        const blinking = crossing.phase === `${lane}_PARPADEO` || (lane === 'A' && crossing.phase === 'P_VERDE');
        setText(`light${lane}`, blinking ? 'Titilante' : labels[color]);
      }
      const ready = eligible(state);
      $('request').disabled = !ready;
      setText('requestLabel', active ? 'Prioridad en curso' : 'Solicitar prioridad');
      let message = 'La señal del celular todavía es débil.';
      if (ready) message = 'Celular en rango. Puedes solicitar prioridad.';
      if (hasNormalGreenA(crossing.phase)) message = 'La vía A ya tiene verde.';
      if (passed) message = 'La unidad ya cruzó la intersección.';
      if (active) message = `Solicitud aceptada de ${RESPONDERS[crossing.priorityUnit].toLowerCase()}.`;
      setText('message', message);
      const leftScene = unit.position > LANES[unit.lane].end;
      setText('rssi', leftScene ? '—' : `${Math.trunc(state.rssi)} dBm`);
      setText('distance', leftScene ? '—' : `${radioDistance(state).toFixed(1)} m`);
      setText('indicator', cameraEnabled(crossing) ? 'Encendida' : 'Apagada');
      setText('events', String(crossing.events));
      setText('stopped', `${unit.stopped.toFixed(1)} s`);
      for (const step of steps) {
        if (step.id === `step-${crossing.phase}`) step.setAttribute('aria-current', 'step');
        else step.removeAttribute('aria-current');
      }
    }

    function setPlaying(value) {
      playing = value;
      $('play').dataset.playing = playing;
      setText('playLabel', playing ? 'Pausar' : 'Reproducir');
    }

    function syncUnits() {
      for (const button of units) button.setAttribute('aria-pressed', String(button.dataset.unit === state.unit));
      for (const unit of Object.keys(RESPONDERS)) {
        const tag = $(`tag-${unit}`);
        tag.dataset.selected = state.unit === unit;
        tag.setAttribute('aria-pressed', String(state.unit === unit));
      }
    }

    function useUnit(unit) {
      selectUnit(state, unit);
      syncUnits();
      sync();
      world?.refresh();
    }
    for (const button of units) button.onclick = () => useUnit(button.dataset.unit);
    for (const unit of Object.keys(RESPONDERS)) $(`tag-${unit}`).onclick = () => useUnit(unit);
    $('crossing').onchange = () => {
      selectCrossing(state, $('crossing').value);
      sync();
      world?.refresh();
    };

    $('play').onclick = () => setPlaying(!playing);
    $('reset').onclick = () => {
      setPlaying(false);
      world?.reset();
      state = newSimulation();
      $('crossing').value = state.crossing;
      syncUnits();
      sync();
    };
    $('request').onclick = () => {
      if (!requestPriority(state)) return;
      setPlaying(true);
      sync();
    };
    syncUnits();
    sync();

    async function openWorld() {
      try {
        const image = $('material-atlas');
        if (image) await image.decode().catch(() => {});
        world = makeWorld(image?.naturalWidth ? image : null);
        $('fallback').hidden = true;
      } catch (error) {
        $('fallback').textContent = 'El navegador no pudo abrir la escena 3D. Puedes seguir probando el ciclo desde el panel.';
        for (const control of [...views, $('zoomIn'), $('zoomOut')]) control.disabled = true;
        console.error(error);
      }
    }
    openWorld();

    let previous = performance.now();
    let buffer = 0;
    let lastSync = -1;
    function frame(now) {
      const dt = Math.min(0.15, (now - previous) / 1000);
      previous = now;
      if (playing) {
        buffer += dt;
        while (buffer >= 1 / 60) {
          advance(state, 1 / 60);
          buffer -= 1 / 60;
        }
        if (state.time < lastSync || state.time - lastSync >= 0.08) {
          sync();
          lastSync = state.time;
        }
      }
      world?.render(state, dt, playing);
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);

    function makeWorld(atlas) {
      const rgb = hex => new THREE.Color(hex).convertSRGBToLinear();
      const scene = new THREE.Scene();
      scene.background = rgb(0xb8c9bf);
      scene.fog = new THREE.Fog(rgb(0xb8c9bf), 125, 610);
      const camera = new THREE.PerspectiveCamera(41, 1, 0.25, 1400);
      const renderer = new THREE.WebGLRenderer({antialias:true, powerPreference:'high-performance'});
      renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
      renderer.outputEncoding = THREE.sRGBEncoding;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 0.94;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      scene.add(new THREE.HemisphereLight(rgb(0xdceaff), rgb(0x98907d), 0.93));
      const sun = new THREE.DirectionalLight(rgb(0xffe3b9), 2.13);
      sun.position.set(-43, 61, -36);
      sun.castShadow = true;
      sun.shadow.mapSize.set(2048, 2048);
      Object.assign(sun.shadow.camera, {left:-44, right:44, top:41, bottom:-41, near:3, far:125});
      sun.shadow.normalBias = 0.055;
      sun.shadow.bias = -0.00014;
      scene.add(sun);
      setReflections();
      const canvas = renderer.domElement;
      canvas.tabIndex = 0;
      canvas.setAttribute('aria-label', 'Escena 3D. Usa las flechas para girar o recorrer el barrio y las teclas más y menos para cambiar el zoom.');
      viewer.prepend(canvas);

      function setReflections() {
        const sky = document.createElement('canvas');
        sky.width = 256;
        sky.height = 128;
        const ctx = sky.getContext('2d');
        const gradient = ctx.createLinearGradient(0, 0, 0, sky.height);
        gradient.addColorStop(0, '#84a9c4');
        gradient.addColorStop(.40, '#bdd4dd');
        gradient.addColorStop(.50, '#ede0be');
        gradient.addColorStop(.53, '#646e5e');
        gradient.addColorStop(1, '#383c32');
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, sky.width, sky.height);
        const sunlight = ctx.createRadialGradient(87, 37, 1, 87, 37, 39);
        sunlight.addColorStop(0, '#fff6dd');
        sunlight.addColorStop(1, '#fff6dd00');
        ctx.fillStyle = sunlight;
        ctx.fillRect(0, 0, sky.width, sky.height);
        const texture = new THREE.CanvasTexture(sky);
        texture.encoding = THREE.sRGBEncoding;
        texture.mapping = THREE.EquirectangularReflectionMapping;
        const generator = new THREE.PMREMGenerator(renderer);
        scene.environment = generator.fromEquirectangular(texture).texture;
        generator.dispose();
        texture.dispose();
      }

      let seed = 8521;
      const random = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
      };
      const boxGeo = new THREE.BoxGeometry();
      const postGeo = new THREE.CylinderGeometry(1, 1, 1, 12);
      const foliageGeo = new THREE.IcosahedronGeometry(1, 1);
      const canopyGeo = new THREE.IcosahedronGeometry(1, 2);
      const canopyVertices = canopyGeo.attributes.position;
      for (let i = 0; i < canopyVertices.count; i++) {
        const x = canopyVertices.getX(i), y = canopyVertices.getY(i), z = canopyVertices.getZ(i);
        const shape = 1 + .11 * Math.sin(x * 15.9 + y * 5.4) * Math.sin(z * 13.9 + y * 7.7);
        canopyVertices.setXYZ(i, x * shape, y * shape, z * shape);
      }
      canopyGeo.computeVertexNormals();
      const BLOCK = 48;
      const CITY_EDGE = BLOCK * 4;
      const LOCAL_ROAD = 3.65;
      const METRO_X = 36.5;
      const COLTEJER_X = 42.7;
      const COLTEJER_Z = -19.8;
      const batches = new Map();
      const matrix = new THREE.Object3D();
      const materials = new Map();
      const surfaceMaps = new Map();
      function material(color, roughness = 0.79) {
        const key = `${color}:${roughness}`;
        if (!materials.has(key)) materials.set(key, new THREE.MeshStandardMaterial({color:rgb(color), roughness, envMapIntensity:.32}));
        return materials.get(key);
      }
      function batch(mat, x, y, z, w, h, d, angle = 0, geometry = boxGeo) {
        const key = `${mat.id}:${geometry.id}`;
        if (!batches.has(key)) batches.set(key, {mat, geometry, items:[]});
        matrix.position.set(x, y, z);
        matrix.scale.set(w, h, d);
        matrix.rotation.set(0, angle, 0);
        matrix.updateMatrix();
        batches.get(key).items.push(matrix.matrix.clone());
      }
      function mesh(parent, geo, mat, x, y, z, w = 1, h = 1, d = 1) {
        const item = new THREE.Mesh(geo, mat);
        item.position.set(x, y, z);
        item.scale.set(w, h, d);
        item.castShadow = true;
        item.receiveShadow = true;
        parent.add(item);
        return item;
      }
      const box = (parent, mat, x, y, z, w, h, d) => mesh(parent, boxGeo, mat, x, y, z, w, h, d);
      const cylinder = (parent, mat, x, y, z, r, height) => mesh(parent, postGeo, mat, x, y, z, r, height, r);
      const white = surface(0xe4dec7, 9, .55, .005);
      const yellow = surface(0xe1a93f, 9, .55, .005);
      const pavement = surface(0xb5ac9c, 1, 2.2, .014);
      const seam = material(0x817f72);
      const pole = material(0x39423c);
      const iron = material(0x282f2b);
      const dark = material(0x242b2a);
      const glass = new THREE.MeshStandardMaterial({color:rgb(0x364846), roughness:.21, metalness:.17, envMapIntensity:.69});
      const concrete = surface(0xc0b7a6, 1, 1.55, .017);

      function surfaceTexture(index) {
        if (surfaceMaps.has(index)) return surfaceMaps.get(index);
        const image = document.createElement('canvas');
        const size = 256;
        image.width = image.height = size;
        const ctx = image.getContext('2d');
        const photographed = atlas && index < 9;
        if (photographed) {
          const width = atlas.naturalWidth / 3;
          const height = atlas.naturalHeight / 3;
          const inset = 6;
          ctx.drawImage(atlas, index % 3 * width + inset, Math.floor(index / 3) * height + inset,
            width - inset * 2, height - inset * 2, 0, 0, size, size);
        }
        const pixels = ctx.getImageData(0, 0, size, size);
        const rgba = pixels.data;
        const photo = new Float32Array(size * size);
        let average = 0;
        for (let i = 0; i < photo.length; i++) {
          const k = i * 4;
          photo[i] = rgba[k] * .2126 + rgba[k + 1] * .7152 + rgba[k + 2] * .0722;
          average += photo[i];
        }
        average /= photo.length;
        const layers = [4, 8, 24, 64].map(width => ({width, values:Float32Array.from({length:width * width}, random)}));
        function noise(layer, x, y) {
          const {width, values} = layer;
          const u = x * width / size;
          const v = y * width / size;
          const i = Math.floor(u);
          const j = Math.floor(v);
          const fade = t => t * t * (3 - 2 * t);
          const tx = fade(u - i);
          const ty = fade(v - j);
          const a = values[j * width + i];
          const b = values[j * width + (i + 1) % width];
          const c = values[((j + 1) % width) * width + i];
          const d = values[((j + 1) % width) * width + (i + 1) % width];
          return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty - .5;
        }
        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            const i = y * size + x;
            const transition = Math.min(1, Math.min(x, y, size - 1 - x, size - 1 - y) / 14);
            const materialDetail = (photo[i] - average) * transition * (index === 2 ? .97 : .68);
            const macro = noise(layers[0], x, y) * (index === 1 || index === 3 ? 24 : 16);
            const medium = noise(layers[1], x, y) * 12 + noise(layers[2], x, y) * 14;
            const grit = noise(layers[3], x, y) * 17 + (random() - .5) * 10;
            const brickRow = Math.floor(y / 32);
            const mortar = index === 2 && !photographed && (y % 32 < 2 || (x + (brickRow % 2) * 32) % 64 < 2) ? 40 : 0;
            const shade = 211 + materialDetail + macro + medium + grit - mortar;
            const k = i * 4;
            rgba[k] = rgba[k + 1] = rgba[k + 2] = shade;
            rgba[k + 3] = 255;
          }
        }
        ctx.putImageData(pixels, 0, 0);
        const map = new THREE.CanvasTexture(image);
        map.encoding = THREE.sRGBEncoding;
        map.wrapS = map.wrapT = THREE.RepeatWrapping;
        map.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
        const bump = map.clone();
        bump.encoding = THREE.LinearEncoding;
        bump.needsUpdate = true;
        const relief = {map, bump};
        surfaceMaps.set(index, relief);
        return relief;
      }

      function surface(color, index, tileMeters, bumpScale, roughness = .89) {
        const {map, bump} = surfaceTexture(index);
        const mat = new THREE.MeshStandardMaterial({color:rgb(color), map, bumpMap:bump, bumpScale, roughness, envMapIntensity:.30});
        mat.onBeforeCompile = shader => {
          shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>', `
            #include <uv_vertex>
            vec4 texturePosition = vec4(position, 1.0);
            #ifdef USE_INSTANCING
              texturePosition = instanceMatrix * texturePosition;
            #endif
            texturePosition = modelMatrix * texturePosition;
            vec3 side = abs(mat3(modelMatrix) * normal);
            vec2 surfacePosition = side.y > max(side.x, side.z) ? texturePosition.xz :
              (side.x > side.z ? texturePosition.zy : texturePosition.xy);
            vUv = surfacePosition / ${tileMeters.toFixed(3)};
          `);
        };
        mat.customProgramCacheKey = () => `mundo-uv-${tileMeters}`;
        return mat;
      }

      function plane(mat, x, y, z, w, d) {
        const item = mesh(scene, new THREE.PlaneGeometry(w, d), mat, x, y, z);
        item.rotation.x = -Math.PI / 2;
        item.castShadow = false;
        return item;
      }
      function townPoint(x, z) {
        if (x >= 0 && x <= BLOCK) return [x, z];
        const distance = Math.max(Math.abs(x), Math.abs(z));
        const outer = Math.min(1, Math.max(0, (distance - BLOCK) / (BLOCK * 2.45)));
        const core = Math.min(1, Math.abs(x) / BLOCK) * Math.min(1, Math.abs(z) / BLOCK);
        const weight = outer * outer * (3 - 2 * outer) * core;
        return [x + weight * (20 * Math.sin(z / 63 + x / 184) + z * .091),
          z + weight * (16 * Math.sin(x / 54 - z / 95) - x * .082)];
      }
      function townSlab(mat, x, y, z, width, length, across = 5, along = 5) {
        const geometry = new THREE.PlaneGeometry(width, length, across, along);
        geometry.rotateX(-Math.PI / 2);
        geometry.translate(x, y, z);
        const points = geometry.attributes.position;
        for (let index = 0; index < points.count; index++) {
          const [px, pz] = townPoint(points.getX(index), points.getZ(index));
          points.setXYZ(index, px, y, pz);
        }
        mesh(scene, geometry, mat, 0, 0, 0).castShadow = false;
      }
      townSlab(surface(0x77705c, 5, 3.8, .023), 0, -.07, 0, CITY_EDGE * 2 + 10, CITY_EDGE * 2 + 10, 24, 24);
      const street = surface(0x5a5d57, 0, 3.4, .031, .98);
      const streetLength = CITY_EDGE * 2 + 10;
      plane(street, 0, 0, 0, streetLength, ROAD * 2);
      plane(street, 0, -0.005, 0, streetLength, ROAD * 2).rotation.z = Math.PI / 2;
      for (let index = -4; index <= 4; index++) {
        if (index === 0) continue;
        townSlab(street, 0, -.008, index * BLOCK, streetLength, LOCAL_ROAD * 2, 48, 3);
        townSlab(street, index * BLOCK, -.010, 0, LOCAL_ROAD * 2, streetLength, 3, 48);
      }
      const terrainGeometry = new THREE.PlaneGeometry(1120, 1120, 88, 88);
      terrainGeometry.rotateX(-Math.PI / 2);
      const terrainPoints = terrainGeometry.attributes.position;
      for (let i = 0; i < terrainPoints.count; i++) {
        const x = terrainPoints.getX(i), z = terrainPoints.getZ(i);
        const valley = CITY_EDGE + 38;
        const slope = Math.max(0, Math.min(1, (Math.abs(x) - valley) / 118));
        const peakDistance = (Math.abs(x) - 408) / 176;
        const ridge = Math.exp(-(peakDistance * peakDistance));
        const ridges = 84 + 34 * Math.sin(z / 88) + 20 * Math.sin(z / 38 + x / 49) + 12 * Math.cos(x / 26 + z / 20);
        terrainPoints.setY(i, -0.51 + slope * slope * ridge * ridges);
      }
      terrainGeometry.computeVertexNormals();
      const terrain = mesh(scene, terrainGeometry, surface(0x586e4a, 4, 13, .07), 0, 0, 0);
      terrain.castShadow = false;

      function roadDecals() {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 256;
        const ctx = canvas.getContext('2d');
        const faded = ctx.createRadialGradient(125, 130, 13, 128, 128, 127);
        faded.addColorStop(0, '#171c1755');
        faded.addColorStop(.68, '#24282036');
        faded.addColorStop(1, '#24282000');
        ctx.fillStyle = faded;
        ctx.fillRect(0, 0, 256, 256);
        ctx.strokeStyle = '#1d201b85';
        ctx.lineWidth = 1.9;
        for (const [x, y, turn] of [[10, 143, 34], [64, 162, -60], [144, 158, 69], [180, 122, -43]]) {
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + 33, y - 14);
          ctx.lineTo(x + 50, y + 8);
          ctx.lineTo(x + 68, y + turn);
          ctx.stroke();
        }
        const texture = new THREE.CanvasTexture(canvas);
        texture.encoding = THREE.sRGBEncoding;
        const mat = new THREE.MeshStandardMaterial({map:texture, transparent:true, depthWrite:false, roughness:1, envMapIntensity:.05});
        for (const [x, z, angle, size] of [[-20,2.3,.4,3.3],[-18,-2.9,2.2,4.3],[-10.1,3.5,.2,2.1],[-4.1,1.9,1.5,2.8],[3,-1.1,2.5,4.9],[15.9,2.9,.3,5.3],[30,-3.2,2.9,4.3],[-2.4,-18.4,1.6,5.2],[1.9,-13.6,.7,3.2],[1.9,12.7,2.2,3.6],[-2.85,25.7,.9,5.2],[-38.5,1.2,2,4.9]]) {
          plane(mat, x, .007, z, size, size).rotation.z = angle;
        }
      }
      roadDecals();

      const gutter = surface(0x4d5049, 1, 2.5, .012);
      const utility = surface(0x4b4b43, 8, .67, .012, .67);
      function asphaltDetail(axis, side) {
        for (let t = 10; t < CITY_EDGE; t += 5.4) {
          if (Math.abs(t - Math.round(t / BLOCK) * BLOCK) < 7) continue;
          const position = t * side;
          const x = axis ? 0 : position;
          const z = axis ? position : 0;
          batch(yellow, x, 0.012, z, axis ? 0.115 : 2.8, 0.012, axis ? 2.8 : 0.115);
        }
        for (const track of [-1, 1]) {
          const curb = (ROAD - .18) * track;
          batch(gutter, axis ? curb : side * 48, .003, axis ? side * 48 : curb, axis ? .18 : 80, .004, axis ? 80 : .18);
        }
      }
      for (const axis of [0, 1]) {
        for (const side of [-1, 1]) {
          asphaltDetail(axis, side);
          for (let i = -3; i <= 3; i++) {
            const cross = i * 1.14;
            batch(white, axis ? cross : side * 6.13, 0.016, axis ? side * 6.13 : cross, axis ? 0.57 : 2.34, 0.018, axis ? 2.34 : 0.57);
          }
          batch(white, axis ? side * LANE_OFFSET : side * 8.2, 0.022, axis ? side * 8.2 : -side * LANE_OFFSET, axis ? 3.95 : 0.24, 0.016, axis ? 0.24 : 3.95);
          batch(utility, axis ? -side * 1.12 : side * 13.9, 0.012, axis ? side * 13.9 : side * 1.12, 0.41, 0.042, 0.41, 0, postGeo);
          for (let grille = -3; grille <= 3; grille++) {
            batch(iron, axis ? -side * 1.12 + grille * .082 : side * 13.9, .033, axis ? side * 13.9 : side * 1.12 + grille * .082, axis ? .025 : .45, .007, axis ? .45 : .025);
          }
        }
      }

      for (const xSign of [-1, 1]) {
        for (const zSign of [-1, 1]) {
          const length = BLOCK - LOCAL_ROAD - ROAD;
          const span = xSign > 0 ? 16.5 : length;
          const center = ROAD + length / 2;
          const edgeCenter = ROAD + span / 2;
          batch(pavement, edgeCenter * xSign, 0.09, center * zSign, span, 0.22, length);
          batch(concrete, edgeCenter * xSign, 0.135, 4.7 * zSign, span, 0.27, 0.3);
          batch(concrete, 4.7 * xSign, 0.135, center * zSign, 0.3, 0.27, length);
          for (let i = 8; i < BLOCK - LOCAL_ROAD; i += 2.4) {
            if (i < ROAD + span) batch(seam, i * xSign, 0.201, 6.2 * zSign, 0.026, 0.006, 2.7);
            batch(seam, 6.2 * xSign, 0.201, i * zSign, 2.7, 0.006, 0.026);
          }
          batch(yellow, xSign * 5.35, 0.211, zSign * 6.55, 0.68, 0.019, 1.38);
          batch(yellow, xSign * 6.55, 0.211, zSign * 5.35, 1.38, 0.019, 0.68);
          for (let tile = -2; tile <= 2; tile++) {
            for (let stud = -2; stud <= 2; stud++) {
              batch(yellow, xSign * 5.35 + tile * .108, .23, zSign * 6.55 + stud * .20, .031, .018, .031, 0, postGeo);
              batch(yellow, xSign * 6.55 + tile * .19, .23, zSign * 5.35 + stud * .11, .031, .018, .031, 0, postGeo);
            }
          }
        }
      }

      function signTexture(text, foreground, background, width = 512) {
        const image = document.createElement('canvas');
        image.width = width;
        image.height = 128;
        const ctx = image.getContext('2d');
        if (background) {
          ctx.fillStyle = background;
          ctx.fillRect(0, 0, width, 128);
        }
        ctx.font = 'bold 71px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = foreground;
        ctx.fillText(text, width / 2, 66, width - 24);
        const texture = new THREE.CanvasTexture(image);
        texture.encoding = THREE.sRGBEncoding;
        texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
        return new THREE.MeshBasicMaterial({map:texture, transparent:!background, depthWrite:!!background});
      }

      const facadeWindow = [glass, material(0x596d63, 0.20), material(0x3d4c46, 0.29)];
      const facadeFrame = surface(0xd1c2a7, 3, 1.75, .012);
      const vents = surface(0x797e72, 8, 1.1, .013, .64);
      function building(x, z, w, d, floors, color, roofColor, shop) {
        const height = floors * 2.85 + 0.44;
        const brick = color === 0x916450 || color === 0x9b8267;
        const wall = surface(color, brick ? 2 : 3, brick ? 1.44 : 2.7, brick ? .035 : .016);
        const roof = surface(roofColor, 5, 1.65, .023);
        const frame = facadeFrame;
        batch(wall, x, height / 2 + 0.23, z, w, height, d);
        batch(roof, x, height + 0.29, z, w + 0.34, 0.22, d + 0.34);
        for (const side of [-1, 1]) {
          batch(wall, x + side * (w / 2 - 0.07), height + 0.58, z, 0.18, 0.53, d);
          batch(wall, x, height + 0.58, z + side * (d / 2 - 0.07), w, 0.53, 0.18);
          batch(frame, x, 0.37, z + side * d / 2, w, 0.28, 0.18);
        }
        batch(concrete, x + w * 0.23, height + 0.62, z - d * 0.28, 1.45, 0.67, 0.96);
        batch(iron, x - w * 0.31, height + 0.69, z + d * 0.25, 0.84, 0.66, 0.84, 0.2, postGeo);
        batch(vents, x + w * .11, height + .64, z + d * .28, 1.63, .55, .86);
        for (let louver = 0; louver < 6; louver++) {
          batch(dark, x + w * .11, height + .455 + louver * .067, z + d * .28 + .443, 1.4, .024, .023);
        }
        batch(pole, x - w * .29, height + .77, z + d * .26, 2.7, .082, .08);
        batch(roof, x, height + .412, z, .048, .019, d - .68);
        batch(roof, x + w * .27, height + .412, z, .048, .019, d - .68);
        const faces = [[false, -1], [false, 1], [true, -1], [true, 1]];
        for (const [sideFace, direction] of faces) {
          const span = sideFace ? d : w;
          const face = direction * (sideFace ? w : d) / 2;
          const count = Math.floor(span / 2.7);
          const storefront = shop && !sideFace && direction === 1;
          const facade = (mat, offset, y, width, tall, depth, push = 0) => {
            const lateral = face + direction * push;
            batch(mat, x + (sideFace ? lateral : offset), y, z + (sideFace ? offset : lateral), sideFace ? depth : width, tall, sideFace ? width : depth);
          };
          for (let row = 0; row < floors; row++) {
            for (let col = 0; col < count; col++) {
              const offset = (col - (count - 1) / 2) * 2.57;
              const y = row * 2.85 + 1.7;
              const width = storefront && row === 0 ? 2.15 : 1.45;
              const tall = storefront && row === 0 ? 1.65 : 1.29;
              facade(frame, offset, y, width + 0.15, tall + 0.15, 0.10, 0.027);
              facade(facadeWindow[(col + row + (direction === 1 ? 1 : 0)) % 3], offset, y, width, tall, 0.06, 0.092);
              facade(iron, offset, y, 0.037, tall, 0.024, 0.132);
              if (row > 0) facade(iron, offset, y + .19, width, .025, .026, .132);
              facade(concrete, offset, y - tall / 2 - 0.06, width + 0.28, 0.10, 0.27, 0.11);
              if (storefront && row === 0) {
                facade(iron, offset, .71, width + .045, .31, .054, .112);
                facade(frame, offset, y + .33, width, .04, .023, .142);
              } else if (row > 0 && shop && (col + row) % 3 === 1) {
                facade(frame, offset, y - .72, 1.91, .13, .85, .39);
                facade(iron, offset, y - .07, 1.91, .055, .065, .82);
                facade(iron, offset, y - .51, 1.91, .039, .055, .82);
                for (let rail = -3; rail <= 3; rail++) facade(iron, offset + rail * .26, y - .38, .035, .64, .037, .82);
              }
            }
            if (row > 0) facade(frame, 0, row * 2.85 + 0.21, span + 0.07, 0.07, 0.09, 0.036);
          }
          if (!storefront) continue;
          facade(material(shop[1]), 0, 2.72, span - 0.48, 0.32, 1.22, 0.6);
          for (let strip = -3; strip <= 3; strip++) facade(frame, strip * 1.05, 2.892, 0.40, 0.022, 1.23, 0.60);
          const sign = mesh(scene, new THREE.PlaneGeometry(4.5, 0.79), signTexture(shop[0], '#f3ebd1', shop[2]), x, 3.44, z + d / 2 + 0.08);
          sign.castShadow = false;
        }
      }
      building(-15.1, -15.6, 12.6, 10.6, 3, 0x916450, 0x725448, ['CAFÉ', 0x4d684e, '#344c36']);
      building(13.9, -16.0, 11.5, 11.0, 3, 0xb7a68b, 0x797a63, ['FARMACIA', 0x61756a, '#3e6251']);
      building(-31.2, -17.1, 13.4, 13, 3, 0x9a8d71, 0x766c58);
      building(14.9, 23.9, 10.3, 10.3, 2, 0xb59d78, 0x766b58);
      building(-23.8, 29.5, 15.2, 13.8, 2, 0x9b8267, 0x696754);
      for (const [x, z, floors] of [[-17,-35,4], [14,-35,3], [-34,-34,4]]) {
        building(x, z, 12, 12, floors, 0x9e9683, 0x78786a);
      }

      const grass = surface(0x5c6941, 4, 1.45, .038);
      const mulch = surface(0x5c4937, 4, .98, .032);
      const bark = surface(0x554735, 6, 1.15, .042);
      const leaves = [0x3c572f, 0x4d6835, 0x607c43, 0x6e8348, 0x967f3d, 0xa08741].map(color => surface(color, 7, 1.12, .024));
      const trunk = new THREE.CylinderGeometry(.60, 1, 1, 10);
      function tree(x, z, height, golden = false) {
        batch(mulch, x, 0.231, z, 1.25, 0.065, 1.25);
        batch(bark, x, height * 0.31 + 0.2, z, 0.12 + height * 0.012, height * 0.62, 0.12 + height * 0.012, 0, trunk);
        for (let i = 0; i < 3; i++) {
          const angle = i * 2.094 + height;
          const from = new THREE.Vector3(x, height * .40, z);
          const to = from.clone().add(new THREE.Vector3(Math.cos(angle) * height * .21, height * .27, Math.sin(angle) * height * .21));
          const pivot = from.clone().lerp(to, .5);
          const branch = mesh(scene, trunk, bark, pivot.x, pivot.y, pivot.z, .086, from.distanceTo(to), .086);
          branch.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.sub(from).normalize());
        }
        for (let i = 0; i < 38; i++) {
          const turn = i * 2.399;
          const radius = (0.28 + 0.72 * random()) * height * 0.29;
          const lump = height * (0.08 + 0.09 * random());
          const color = (golden ? 2 : 0) + Math.floor(random() * 4);
          batch(leaves[color], x + Math.cos(turn) * radius, height * (0.57 + random() * 0.30), z + Math.sin(turn) * radius, lump * 1.28, lump, lump * 1.09, turn, canopyGeo);
        }
      }
      batch(grass, -19.8, 0.24, 16.9, 17.5, 0.12, 16.8);
      batch(pavement, -19.8, 0.313, 17.7, 17.5, 0.04, 1.52);
      batch(pavement, -18.2, 0.315, 16.9, 1.42, 0.04, 16.8);
      batch(concrete, 13.4, 0.22, 11.5, 13.8, 0.04, 9);
      for (const [x,z,h,golden] of [[-24,12.2,4.8,true],[-27,21.4,5.7],[-14,22.7,5.4],[-11.5,14.4,4.15],[-12.7,-7.5,4.3,true],[-26,-7.9,5.6],[8.1,-11.2,4.8],[18.9,-8.1,4.2,true],[8.2,16,5.2],[-36,7.8,4.6],[-39,-8,5.8],[8,-31,5.6],[8,-42,5.1],[-8,-29,5.1],[8,33,4.9]]) tree(x,z,h,golden);

      function buildDistrict() {
        const walls = [surface(0x9d6752, 2, .90, .025), surface(0xab9780, 3, 1.72, .014), surface(0x858e80, 3, 1.72, .014), surface(0xc1ae94, 3, 1.72, .014)];
        const roofs = [surface(0x7e7161, 5, 1.65, .018), surface(0x766351, 5, 1.65, .018)];
        for (let row = -4; row < 4; row++) {
          for (let column = -4; column < 4; column++) {
            if ([row, column].every(value => value === -1 || value === 0)) continue;
            const x = (column + .5) * BLOCK;
            const z = (row + .5) * BLOCK;
            const length = BLOCK - 2 * LOCAL_ROAD;
            if (column === 0) {
              townSlab(pavement, 12.35, .20, z, 17.4, length);
              for (const dz of [-13, 11]) districtTree(12.6, z + dz);
              batch(walls[(row + 4) % walls.length], 13, 4.25, z - 2, 11.0, 8.1, 11.5);
              batch(roofs[(row + 4) % roofs.length], 13, 8.3, z - 2, 11.2, .28, 11.7);
              continue;
            }
            townSlab(pavement, x, .20, z, length, length);
            if ((row === -2 && column === 1) || (row * row + column * column * 3) % 11 === 3) {
              townSlab(grass, x, .23, z, length - 5, length - 5);
              townSlab(concrete, x, .25, z, length - 5, 2.2);
              townSlab(concrete, x, .25, z, 2.2, length - 5);
              const [parkX, parkZ] = townPoint(x, z);
              batch(concrete, parkX, .26, parkZ, 6.5, .10, 6.5, 0, postGeo);
              for (const dx of [-11, 11]) for (const dz of [-11, 11]) districtTree(x + dx, z + dz);
              continue;
            }
            for (const dx of [-10.4, 10.4]) {
              for (const dz of [-10.2, 10.2]) {
                if (random() < .19) { districtTree(x + dx, z + dz); continue; }
                const bx = x + dx + (random() - .5) * 2.5;
                const bz = z + dz + (random() - .5) * 2.5;
                const w = 11.3 + random() * 5.1;
                const d = 10.1 + random() * 5.6;
                const floors = 2 + Math.floor(random() * 5) + ((row === -3 && column % 2 === 0 && dx > 0) ? 3 : 0);
                const height = floors * 2.72;
                const wall = walls[Math.floor(random() * walls.length)];
                const roof = roofs[Math.floor(random() * roofs.length)];
                const [wx, wz] = townPoint(bx, bz);
                const [tx, tz] = townPoint(bx + 1, bz);
                const rotation = -Math.atan2(tz - wz, tx - wx);
                const cosine = Math.cos(rotation), sine = Math.sin(rotation);
                const blockPart = (mat, px, py, pz, width, tall, depth) => {
                  batch(mat, wx + cosine * px + sine * pz, py, wz - sine * px + cosine * pz, width, tall, depth, rotation);
                };
                blockPart(wall, 0, height / 2 + .20, 0, w, height, d);
                blockPart(roof, 0, height + .30, 0, w + .22, .30, d + .24);
                blockPart(concrete, w * .22, height + .85, -d * .22, .21 * w, 1.15, .19 * d);
                for (const side of [-1, 1]) {
                  for (let floor = 0; floor < floors; floor++) {
                    const y = 1.78 + 2.72 * floor;
                    for (let win = -1; win <= 1; win++) {
                      blockPart(glass, win * w * .28, y, side * d / 2, w * .133, 1.16, .09);
                      blockPart(glass, side * w / 2, y, win * d * .28, .09, 1.14, d * .133);
                    }
                  }
                }
              }
            }
            districtTree(x - 17.5, z + 16.6);
            districtTree(x + 17.5, z - 16.6);
          }
        }
      }

      function districtTree(x, z) {
        [x, z] = townPoint(x, z);
        const height = 3.5 + random() * 2.85;
        batch(bark, x, height * .39, z, .16, height * .78, .16, 0, trunk);
        for (let j = 0; j < 7; j++) {
          const angle = j * 2.399;
          const radius = height * (.06 + random() * .19);
          const leaf = height * (.20 + random() * .11);
          batch(leaves[j % leaves.length], x + Math.cos(angle) * radius, height * (.60 + random() * .25), z + Math.sin(angle) * radius, leaf, leaf, leaf, angle, foliageGeo);
        }
      }
      buildDistrict();

      function riverCenter(z) {
        return 26.3 + 1.52 * Math.sin(z / 39) + .77 * Math.cos(z / 69);
      }
      function riverStrip(mat, width, offset, y) {
        const geometry = new THREE.PlaneGeometry(width, 396, 4, 104);
        geometry.rotateX(-Math.PI / 2);
        const points = geometry.attributes.position;
        for (let i = 0; i < points.count; i++) {
          const z = points.getZ(i);
          points.setXYZ(i, points.getX(i) + riverCenter(z) + offset, y, z);
        }
        mesh(scene, geometry, mat, 0, 0, 0).castShadow = false;
      }
      const flowTime = {value:0};
      const water = new THREE.MeshStandardMaterial({color:rgb(0x476e73), roughness:.22, metalness:.19, envMapIntensity:.85});
      water.onBeforeCompile = shader => {
        shader.uniforms.flowTime = flowTime;
        shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 riverPosition;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nriverPosition = position.xz;');
        shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 riverPosition;\nuniform float flowTime;')
          .replace('#include <color_fragment>', `#include <color_fragment>
            vec2 p = riverPosition;
            float ripple = sin(p.y * 3.14 - flowTime + 1.4 * sin(p.x * 2.0 + p.y * .26));
            float drift = sin(p.y * 7.25 - flowTime * 2.2 - p.x * 2.3);
            float shine = pow(.5 + .5 * ripple, 7.0) * (.5 + .5 * drift);
            diffuseColor.rgb *= .96 + .09 * ripple + .19 * shine;
          `);
      };
      riverStrip(concrete, 10.8, 0, -.062);
      riverStrip(water, 8.75, 0, -.030);
      riverStrip(grass, 2.33, -5.79, -.005);
      riverStrip(grass, 2.18, 5.75, -.006);
      riverStrip(pavement, 1.1, -5.13, -.002);
      riverStrip(pavement, 1.1, 5.14, -.003);
      const embankment = surface(0x8b9382, 1, 2.4, .02);
      for (let z = -196; z <= 195; z += 4) {
        if (Math.abs(z - Math.round(z / BLOCK) * BLOCK) <= 5) continue;
        const x = riverCenter(z);
        const angle = Math.atan2(riverCenter(z + 1) - x, 1);
        for (const bank of [-1, 1]) {
          batch(embankment, x + bank * 4.52, .07, z, .38, .22, 4.03, angle);
          if (z % 16 === 12 || z % 16 === -12) {
            const treeX = x + bank * 6.63;
            batch(bark, treeX, 1.1, z, .12, 2.2, .12, 0, trunk);
            batch(leaves[(bank + 1) / 2], treeX, 2.6, z, 1.16, 1.02, 1.16, angle, canopyGeo);
          }
        }
      }
      for (const [z, width] of [[0, 9.12], [-48, 7.42], [48, 7.42], [-22, 1.4], [26, 1.5], [-96, 7.42], [96, 7.42]]) {
        const x = riverCenter(z);
        const footbridge = width < 2;
        batch(concrete, x, footbridge ? .10 : -.15, z, 11.4, footbridge ? .13 : .22, width + .3);
        if (footbridge) batch(pavement, x, .18, z, 11.32, .045, width);
        for (const side of [-1, 1]) {
          batch(pole, x, .77, z + side * (width / 2 + .11), 11.44, .05, .06);
          for (let rail = -5.3; rail <= 5.3; rail += 1.12) batch(pole, x + rail, .41, z + side * (width / 2 + .11), .037, .74, .042);
        }
      }

      const railSteel = material(0x878f86, .34);
      for (let z = -188; z < 192; z += 12) {
        if (Math.abs(z - Math.round(z / BLOCK) * BLOCK) < 5) continue;
        batch(concrete, METRO_X, 2.79, z, 1.43, 5.6, 1.28);
        batch(concrete, METRO_X, 5.52, z, 6.53, .61, 1.48);
      }
      batch(concrete, METRO_X, 5.95, 0, 7.4, .65, 394);
      for (const direction of [-1, 1]) {
        const x = METRO_X + direction * 1.97;
        batch(iron, x, 6.39, 0, 2, .075, 394);
        for (const offset of [-.76, .76]) batch(railSteel, x + offset, 6.53, 0, .094, .101, 394);
      }
      batch(concrete, METRO_X + 4.65, 5.96, -34, 3.1, .80, 22.7);
      batch(glass, METRO_X + 4.66, 9.66, -34, 3.2, .27, 22.7);
      for (let z = -44; z < -24; z += 4) {
        batch(pole, METRO_X + 3.46, 8.04, z, .13, 3.15, .13);
        batch(pole, METRO_X + 5.92, 8.04, z, .13, 3.15, .13);
      }
      function metroTrain(direction) {
        const train = new THREE.Group();
        train.position.x = METRO_X + direction * 1.97;
        train.position.y = 6.61;
        train.rotation.y = direction > 0 ? -Math.PI / 2 : Math.PI / 2;
        scene.add(train);
        const paint = material(0xd1d6c9, .39);
        const stripe = material(0x4c8d60, .44);
        const geometry = bodyGeometry([[-7.72,.31,2.67,1.04,1.06],[-7.26,.26,2.88,1.31,1.26],[7.26,.26,2.88,1.31,1.26],[7.72,.31,2.67,1.04,1.06]]);
        for (let index = -1; index <= 1; index++) {
          const x = index * 16.13;
          mesh(train, geometry, paint, x, 0, 0);
          box(train, dark, x + 7.76, 1.85, 0, .08, 1.02, 1.94);
          box(train, dark, x - 7.76, 1.85, 0, .08, 1.02, 1.94);
          for (const side of [-1, 1]) {
            box(train, stripe, x, .89, side * 1.305, 15.1, .31, .042);
            for (let win = -4; win <= 4; win++) box(train, glass, x + 1.51 * win, 1.96, side * 1.277, 1.10, .63, .052);
            for (const door of [-2.95, 2.95]) box(train, pole, x + door, 1.55, side * 1.30, .027, 1.80, .043);
          }
          for (const axle of [-5.2, 5.2]) box(train, dark, x + axle, .22, 0, 1.66, .55, 2.5);
        }
        return {train, direction};
      }
      const trains = [metroTrain(1), metroTrain(-1)];

      const tower = new THREE.Shape();
      tower.moveTo(-10.8, 0);
      tower.lineTo(10.8, 0);
      tower.lineTo(10.8, 54.8);
      tower.lineTo(5.1, 69);
      tower.lineTo(.2, 90);
      tower.lineTo(-3.9, 77);
      tower.lineTo(-10.8, 59.8);
      tower.closePath();
      const towerScale = .29;
      const towerWidth = .218;
      const towerGeometry = new THREE.ExtrudeGeometry(tower, {depth:14.5, bevelEnabled:false});
      towerGeometry.scale(towerWidth, towerScale, towerScale);
      const towerStone = surface(0xc1bdb1, 3, 2.6, .020);
      mesh(scene, towerGeometry, towerStone, COLTEJER_X, .20, COLTEJER_Z - 7.25 * towerScale);
      batch(concrete, COLTEJER_X, .08, COLTEJER_Z, 5.33, .16, 10.1);
      for (const side of [-1, 1]) {
        for (let level = 3; level < 68; level += 2.20) {
          const width = level < 54 ? 20.0 : 21 - (level - 54) * .99;
          batch(glass, COLTEJER_X - (level > 54 ? (level - 54) * .1 * towerWidth : 0), .20 + level * towerScale, COLTEJER_Z + side * 7.27 * towerScale, width * towerWidth, .98 * towerScale, .065);
        }
        for (const x of [-7.7, -3.85, 0, 3.85, 7.7]) {
          batch(towerStone, COLTEJER_X + x * towerWidth, 30 * towerScale, COLTEJER_Z + side * 7.38 * towerScale, .14, 57.5 * towerScale, .08);
        }
      }

      function bench(x, z, orientation) {
        const wood = material(0x7e5b3d);
        const g = new THREE.Group();
        g.position.set(x, 0.21, z);
        g.rotation.y = orientation;
        scene.add(g);
        box(g, wood, 0, 0.48, 0, 1.85, 0.09, 0.46);
        box(g, wood, 0, 0.79, 0.23, 1.85, 0.23, 0.07);
        for (const side of [-1, 1]) box(g, iron, side * 0.66, 0.22, 0, 0.095, 0.44, 0.37);
      }
      bench(-21.8, 16.38, 0); bench(-14.6, 18.96, Math.PI); bench(13.8, 8.1, Math.PI);

      function pedestrian(x, z, angle, shirt, skin) {
        const person = new THREE.Group();
        person.position.set(x, 0.21, z);
        person.rotation.y = angle;
        scene.add(person);
        const pants = material(0x404c4e);
        const cloth = material(shirt);
        const face = material(skin);
        mesh(person, foliageGeo, face, 0, 1.6, 0, .12, .145, .12);
        mesh(person, foliageGeo, material(0x3b2e26), 0, 1.685, -.016, .124, .08, .12);
        mesh(person, foliageGeo, cloth, 0, 1.255, 0, .23, .27, .121);
        for (const side of [-1, 1]) {
          cylinder(person, pants, .096 * side, .43, .075 * side, .071, .76).rotation.x = .13 * side;
          cylinder(person, cloth, .215 * side, 1.15, -.075 * side, .046, .39).rotation.z = .13 * side;
          mesh(person, foliageGeo, face, .24 * side, .943, -.075 * side, .046, .068, .046);
          box(person, iron, .096 * side, .066, .075 * side + .035, .143, .09, .24);
        }
      }
      pedestrian(-12, -6.1, 1.2, 0x536e75, 0xb88465);
      pedestrian(-16.4, -6.5, -1.3, 0x9c6843, 0xc99a76);
      pedestrian(12.6, -6.6, -1.1, 0x5f6651, 0x8e5a40);
      pedestrian(-16.6, 9.7, .8, 0x8d5d42, 0xb78263);

      function streetLamp(x, z, angle) {
        const fixture = new THREE.Group();
        fixture.position.set(x, 0.21, z);
        fixture.rotation.y = angle;
        scene.add(fixture);
        cylinder(fixture, pole, 0, 2.75, 0, 0.062, 5.5);
        cylinder(fixture, iron, 0, 0.29, 0, 0.15, 0.58);
        box(fixture, pole, 0, 5.42, 0.65, 0.08, 0.08, 1.35);
        box(fixture, dark, 0, 5.40, 1.40, 0.28, 0.13, 0.55);
        box(fixture, white, 0, 5.32, 1.40, 0.22, 0.04, 0.42);
      }
      for (const [x,z,angle] of [[-21,5.1,Math.PI],[21,-5.1,0],[-5.1,-21,Math.PI/2],[5.1,24,-Math.PI/2],[-41,5.1,Math.PI],[41,-5.1,0],[5.1,45,-Math.PI/2]]) streetLamp(x,z,angle);

      function streetSign(x, z, name, size, angle, height) {
        cylinder(scene, pole, x, height / 2 + .21, z, .045, height);
        const face = signTexture(name, '#f0f3df', '#245948');
        const front = mesh(scene, new THREE.PlaneGeometry(size, .35), face, x, height + .13, z);
        front.castShadow = false;
        front.rotation.y = angle;
        const reverse = front.clone();
        reverse.rotation.y += Math.PI;
        scene.add(reverse);
      }
      streetSign(-7.2, 5.7, 'CIRCULAR 3', 1.85, Math.PI / 2, 2.66);
      streetSign(5.4, -7.2, 'TV. 74', 1.24, 0, 2.70);
      streetSign(-15.4, 12.1, 'PARQUE DE LAURELES', 2.9, 0, 1.97);

      const lampColors = [0xf03e2b, 0xe9a02c, 0x57d57f];
      const dimColors = [0x4b1820, 0x503817, 0x153b2b];
      const lensGeo = new THREE.SphereGeometry(1, 16, 8);
      function signalHead(parent, x, y, z) {
        box(parent, dark, x, y, z, 0.47, 1.25, 0.26);
        box(parent, pole, x, y, z - 0.11, 0.52, 1.30, 0.065);
        return lampColors.map((color, index) => {
          const ly = y + 0.39 - index * 0.39;
          const housing = cylinder(parent, iron, x, ly, z + 0.147, 0.176, 0.18);
          housing.rotation.x = Math.PI / 2;
          box(parent, dark, x, ly + 0.145, z + 0.23, 0.33, 0.07, 0.29);
          const lens = new THREE.MeshStandardMaterial({color:rgb(dimColors[index]), emissive:rgb(color), emissiveIntensity:0, roughness:0.32});
          mesh(parent, lensGeo, lens, x, ly, z + 0.238, 0.132, 0.132, 0.04);
          return lens;
        });
      }
      function signal(x, z, angle, hasCamera) {
        const g = new THREE.Group();
        g.position.set(x, 0.2, z);
        g.rotation.y = angle;
        scene.add(g);
        cylinder(g, pole, 0, 2.75, 0, 0.073, 5.5);
        cylinder(g, iron, 0, 0.2, 0, 0.15, 0.4);
        cylinder(g, concrete, 0, .045, 0, .23, .087);
        for (const dx of [-.128, .128]) for (const dz of [-.128, .128]) cylinder(g, iron, dx, .096, dz, .023, .05);
        box(g, pole, -1.74, 5.47, 0, 3.6, 0.11, 0.12);
        box(g, pole, -3.39, 5.20, 0, 0.09, 0.52, 0.10);
        const lenses = [signalHead(g, -3.39, 4.59, 0), signalHead(g, 0, 2.86, 0)];
        let indicator;
        if (hasCamera) {
          box(g, concrete, .59, .075, -.36, .64, .15, .54);
          box(g, pole, .59, .60, -.36, .54, .95, .43);
          box(g, iron, .59, .70, -.13, .43, .64, .05);
          box(g, concrete, .70, .69, -.097, .039, .084, .035);
          box(g, pole, 0, 3.94, 0.22, 0.09, 0.12, 0.46);
          box(g, concrete, 0, 4.0, 0.43, 0.21, 0.17, 0.40);
          box(g, iron, 0, 4.0, 0.64, 0.15, 0.12, 0.045);
          indicator = new THREE.MeshStandardMaterial({color:0x39443e, emissive:0x7dff6b, emissiveIntensity:0});
          mesh(g, lensGeo, indicator, 0.073, 4.025, 0.67, 0.037, 0.037, 0.017);
        }
        return {lenses, indicator};
      }
      const signals = Object.fromEntries(CROSSINGS.map(crossing => [crossing.id, [
        [signal(crossing.x + RADIO_X, RADIO_Z, -Math.PI / 2, true), signal(crossing.x + 8.8, -5.7, Math.PI / 2, false)],
        [signal(crossing.x - 5.7, -8.8, Math.PI, false), signal(crossing.x + 5.7, 8.8, 0, false)]
      ]]));
      for (const crossing of CROSSINGS.slice(1)) {
        for (const side of [-1, 1]) {
          for (let stripe = -3; stripe <= 3; stripe++) {
            batch(white, crossing.x + side * 6.13, .017, stripe * 1.06, 2.02, .013, .47);
            batch(white, crossing.x + stripe * .99, .016, side * 6.13, .42, .013, 2.02);
          }
          batch(white, crossing.x + side * 8.2, .025, -side * LANE_OFFSET, .22, .013, 3.8);
          batch(white, crossing.x + side * LANE_OFFSET, .023, side * 8.2, 3.34, .013, .22);
        }
      }
      function showSignal(head, color) {
        for (const group of head.lenses) {
          group.forEach((lens, i) => {
            const on = 'RYG'[i] === color;
            lens.emissiveIntensity = on ? 1.8 : 0;
            lens.color.setHex(on ? lampColors[i] : dimColors[i]).convertSRGBToLinear();
          });
        }
      }

      for (let i = 0; i < 5; i++) batch(white, 12.3 + i * 2.78, 0.24, 11.8, .07, .012, 5.15);
      for (const {mat, geometry, items} of batches.values()) {
        const objects = new THREE.InstancedMesh(geometry, mat, items.length);
        items.forEach((item, index) => objects.setMatrixAt(index, item));
        objects.frustumCulled = false;
        objects.castShadow = items.some(item => item.elements[5] > 0.48);
        objects.receiveShadow = true;
        scene.add(objects);
      }

      const tireGeo = new THREE.CylinderGeometry(1, 1, 1, 24);
      tireGeo.rotateX(Math.PI / 2);
      const {map:rubberColor, bump:rubberRelief} = surfaceTexture(8);
      const rubber = new THREE.MeshStandardMaterial({color:rgb(0x282a29), map:rubberColor, bumpMap:rubberRelief, bumpScale:.025, roughness:.91, envMapIntensity:.22});
      const hub = new THREE.MeshStandardMaterial({color:rgb(0x858a84), roughness:.29, metalness:.66, envMapIntensity:.73});
      const bumper = new THREE.MeshStandardMaterial({color:rgb(0x414745), roughness:.46, metalness:.16, envMapIntensity:.42});
      const windowMat = new THREE.MeshStandardMaterial({color:rgb(0x273938), roughness:.15, metalness:.15, envMapIntensity:.78});
      const windshield = new THREE.MeshStandardMaterial({color:rgb(0x344844), roughness:.145, metalness:.20, envMapIntensity:.75});
      const redPaint = material(0xc83d2b, 0.51);
      const whiteLamp = new THREE.MeshStandardMaterial({color:rgb(0xe5e1c5), emissive:rgb(0xefd7a3), emissiveIntensity:.15, roughness:.19, metalness:.25, envMapIntensity:.74});
      const ambulanceName = signTexture('AMBULANCIA', '#912621', null);
      const ambulanceRoof = signTexture('EMERGENCIAS', '#aa302c', null);
      const policeName = signTexture('POLICÍA', '#214c38', null);
      const patrolNumber = signTexture('123', '#214c38', null, 256);
      const policeGreen = material(0x2c6645, .43);
      const reflectYellow = material(0xe2cc58, .55);
      const wheelFace = new THREE.CircleGeometry(1, 24);
      const bodyGeometries = new Map();
      const paints = new Map();

      function wheelTexture() {
        const image = document.createElement('canvas');
        image.width = image.height = 96;
        const ctx = image.getContext('2d');
        ctx.translate(48, 48);
        ctx.fillStyle = '#272f2d';
        ctx.beginPath();
        ctx.arc(0, 0, 47, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#b7b9aa';
        ctx.lineWidth = 4;
        ctx.stroke();
        for (let spoke = 0; spoke < 5; spoke++) {
          ctx.rotate(Math.PI * 2 / 5);
          ctx.fillStyle = '#a9b0a6';
          ctx.beginPath();
          ctx.moveTo(-4, -9);
          ctx.lineTo(-9, -43);
          ctx.lineTo(5, -44);
          ctx.lineTo(4, -9);
          ctx.fill();
        }
        ctx.fillStyle = '#7b8580';
        ctx.beginPath();
        ctx.arc(0, 0, 12, 0, Math.PI * 2);
        ctx.fill();
        const map = new THREE.CanvasTexture(image);
        map.encoding = THREE.sRGBEncoding;
        return new THREE.MeshStandardMaterial({map, color:rgb(0xe7e6da), roughness:.47, metalness:.29, envMapIntensity:.75});
      }
      const wheelDecal = wheelTexture();

      function bodyGeometry(rows) {
        const vertices = [];
        const indices = [];
        rows.forEach(([x, bottom, top, lower, upper]) => {
          const rounding = Math.min(.095, (top - bottom) * .29);
          vertices.push(x,bottom,-lower+rounding, x,bottom,lower-rounding,
            x,bottom+rounding,lower, x,top-rounding,upper,
            x,top,upper-rounding, x,top,-upper+rounding,
            x,top-rounding,-upper, x,bottom+rounding,-lower);
        });
        const sideCount = 8;
        for (let i = 0; i < rows.length - 1; i++) {
          for (let j = 0; j < sideCount; j++) {
            const a = i * sideCount + j;
            const b = i * sideCount + (j + 1) % sideCount;
            indices.push(a, b + sideCount, b, a, a + sideCount, b + sideCount);
          }
        }
        const last = (rows.length - 1) * sideCount;
        for (let i = 1; i < sideCount - 1; i++) indices.push(0, i, i + 1, last, last + i + 1, last + i);
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
        geometry.setIndex(indices);
        const flat = geometry.toNonIndexed();
        geometry.dispose();
        flat.computeVertexNormals();
        return flat;
      }

      const ambulanceBox = bodyGeometry([
        [-2.875,.72,2.485,.91,.91],[-2.76,.70,2.59,.99,.953],[.97,.70,2.59,.99,.95],[1.13,.73,2.43,.94,.90]
      ]);

      function sticker(parent, mat, x, y, z, w, h, rotateY = 0, rotatesFlat = false) {
        const decal = mesh(parent, new THREE.PlaneGeometry(w, h), mat, x, y, z);
        decal.rotation.y = rotateY;
        if (rotatesFlat) decal.rotation.x = -Math.PI / 2;
        decal.castShadow = false;
        decal.receiveShadow = false;
        return decal;
      }

      function makeVehicle(car) {
        const body = new THREE.Group();
        scene.add(body);
        const length = car.length;
        const van = car.kind === 'ambulance';
        const patrol = car.kind === 'police';
        const bus = car.kind === 'bus';
        const suv = car.kind === 'suv' || patrol;
        const half = length / 2;
        const wide = bus ? 1.13 : van ? 1.00 : 0.92;
        const wheelR = bus ? 0.48 : van ? 0.39 : 0.33;
        const roof = bus ? 2.90 : van ? 2.58 : suv ? 1.76 : 1.49;
        if (!paints.has(car.paint)) paints.set(car.paint, new THREE.MeshStandardMaterial({color:rgb(car.paint), metalness:.24, roughness:.29, envMapIntensity:.87}));
        const paint = paints.get(car.paint);
        const tail = new THREE.MeshStandardMaterial({color:0x9b332a, emissive:0xff2b23, emissiveIntensity:0.13, roughness:0.38});

        if (!bodyGeometries.has(car.kind)) {
          const shoulder = bus ? 2.52 : van ? 1.23 : 0.96;
          const hull = bodyGeometry([
            [-half,.36,shoulder-.15,wide*.84,wide*.87],[-half+.16,.32,shoulder-.055,wide*.97,wide*.94],
            [-half+.56,.28,shoulder,wide,wide*.96],[half*.45,.28,shoulder-.02,wide,wide*.96],
            [half-.28,.33,shoulder-.11,wide*.98,wide*.91],[half,.41,shoulder-.22,wide*.83,wide*.80]
          ]);
          const cab = bodyGeometry([
            [-half * (bus ? .98 : .59), shoulder - .035, roof - (bus ? .07 : .42), wide * .985, wide * .86],
            [-half * (bus ? .89 : .30), shoulder - .038, roof, wide * .985, wide * .87],
            [half * (bus ? .88 : .27), shoulder - .037, roof - .02, wide * .985, wide * .82],
            [half * (bus ? .97 : .56), shoulder - .028, shoulder + (bus ? .25 : .07), wide * .94, wide * .88]
          ]);
          bodyGeometries.set(car.kind, {hull, cab});
        }
        const {hull, cab} = bodyGeometries.get(car.kind);
        mesh(body, hull, paint, 0, 0, 0);
        mesh(body, cab, bus ? paint : windshield, 0, 0, 0);
        if (!van && !bus) box(body, paint, -half * .02, roof - .009, 0, length * .293, .045, wide * 1.68);
        if (van) {
          mesh(body, ambulanceBox, paint, 0, 0, 0);
          box(body, paint, half * .39, 1.93, 0, length * .19, .10, wide * 1.74);
          box(body, windshield, half * .62, 1.55, 0, .08, .46, wide * 1.73).rotation.z = .43;
          box(body, iron, -half - .015, 1.64, 0, .021, 1.36, .025);
          sticker(body, ambulanceRoof, -half * .32, 2.603, 0, 2.65, .67, 0, true);
        }
        if (patrol) sticker(body, patrolNumber, -.05, roof + .016, 0, .79, .54, 0, true);
        if (bus) box(body, windshield, half * .968, 2.13, 0, .14, .57, wide * 1.72).rotation.z = .10;
        const wheels = [];
        for (const side of [-1, 1]) {
          for (const end of [-1, 1]) {
            const x = end * half * (bus ? .69 : .65);
            mesh(body, tireGeo, rubber, x, wheelR, side * wide * .89, wheelR, wheelR, wheelR * .62);
            const rim = mesh(body, wheelFace, wheelDecal, x, wheelR, side * (wide * .89 + wheelR * .319), wheelR * .62, wheelR * .62);
            rim.castShadow = false;
            rim.rotation.y = side > 0 ? 0 : Math.PI;
            wheels.push({rim, side, radius:wheelR});
          }
          box(body, whiteLamp, half - .025, bus ? .91 : .71, side * wide * .64, .074, .16, .36);
          box(body, tail, -half + .02, bus ? 1.1 : .72, side * wide * .72, .076, .19, .26);
          box(body, redPaint, -half - .052, .51, side * wide * .69, .03, .046, .17);
          box(body, bumper, half * .29, van ? 1.48 : 1.13, side * (wide + .069), .22, .12, .18);
          box(body, glass, half * .20, van ? 1.48 : 1.13, side * (wide + .088), .033, .087, .13);
          box(body, hub, -half * .10, van ? 1.35 : .86, side * wide, .18, .035, .035);
          if (!van && !bus) {
            box(body, bumper, -.28, .72, side * (wide * .975), .028, .34, .029);
            box(body, hub, .35, .81, side * (wide * .975), .18, .038, .035);
          }
          if (patrol) {
            box(body, policeGreen, -.10, .67, side * (wide * .989), length * .77, .21, .034);
            box(body, reflectYellow, -.10, .54, side * (wide * .989), length * .78, .049, .034);
            sticker(body, policeName, -.48, .858, side * (wide * .989 + .011), 1.61, .26, side > 0 ? 0 : Math.PI);
          }
          if (van || bus) {
            box(body, van ? redPaint : white, van ? -half * .10 : 0, van ? 1.13 : 1.46, side * (wide - .008), length * .96, .22, .026);
            for (let col = 0; col < (bus ? 5 : 2); col++) {
              const x = van ? -.66 - col * 1.18 : -2.70 + col * 1.14;
              box(body, windowMat, x, van ? 1.79 : 2.12, side * (wide - .018), van ? .69 : .91, van ? .42 : .58, .035);
            }
          }
          if (!van) continue;
          sticker(body, ambulanceName, -half * .27, 2.19, side * (wide + .001), 2.81, .42, side > 0 ? 0 : Math.PI);
          box(body, redPaint, -1.47, 1.42, side * (wide + .001), .40, .12, .023);
          box(body, redPaint, -1.47, 1.42, side * (wide + .001), .12, .4, .023);
          box(body, windowMat, half * .63, 1.56, side * wide * .86, .71, .38, .046).rotation.z = -.13;
          box(body, windowMat, -half - .018, 1.99, side * wide * .48, .037, .44, .56);
          box(body, hub, -half - .042, 1.29, side * wide * .40, .032, .043, .17);
          for (let stripe = 0; stripe < 4; stripe++) {
            const reflector = box(body, stripe % 2 === 0 ? redPaint : yellow, -half - .035, .94, side * (.22 + stripe * .16), .021, .36, .11);
            reflector.rotation.x = side * .60;
          }
        }
        box(body, bumper, half - .05, .48, 0, .19, .16, wide * 1.7);
        box(body, bumper, -half + .05, .47, 0, .21, .17, wide * 1.72);
        box(body, iron, half + .018, .66, 0, .026, .18, wide * .62);
        for (let line = -1; line <= 1; line++) box(body, bumper, half + .035, .66 + line * .045, 0, .025, .016, wide * .55);
        box(body, yellow, -half - .045, .59, 0, .025, .13, .29);
        const beacons = [];
        if (van || patrol) {
          const lightX = van ? .94 : .26;
          const lightY = van ? 2.57 : roof + .025;
          box(body, iron, lightX, lightY, 0, .41, .08, wide * 1.59);
          for (const [side, color] of [[-1, 0xff4333], [1, 0x368dff]]) {
            const light = new THREE.MeshStandardMaterial({color, emissive:color, emissiveIntensity:0.85, roughness:0.28});
            box(body, light, lightX, lightY + .09, side * .40, .31, .145, .64);
            beacons.push(light);
          }
        }
        return {body, tail, beacons, wheels};
      }

      const vehicles = new Map();
      const parked = [
        {kind:'car',length:4.28,paint:0x5d6d68,x:17.8,z:11.8,angle:Math.PI/2},
        {kind:'suv',length:4.65,paint:0x787b64,x:20.6,z:11.8,angle:Math.PI/2},
        {kind:'car',length:4.28,paint:0x984938,x:-36.9,z:-6.9,angle:0}
      ];
      for (const car of parked) {
        const model = makeVehicle(car);
        model.body.position.set(car.x, 0.24, car.z);
        model.body.rotation.y = car.angle;
      }
      const presets = {
        crossing:{angle:-0.82, tilt:0.52, radius:77},
        follow:{angle:-1.20, tilt:0.47, radius:23},
        top:{angle:0, tilt:1.56, radius:55},
        district:{angle:-0.21, tilt:1.28, radius:590}
      };
      let selected = 'crossing';
      let orbit = {...presets.crossing};
      let snap = true;
      let dirty = true;
      let drag;
      const target = new THREE.Vector3(-7.8, 0.5, -1.5);
      const desired = new THREE.Vector3();
      const aim = new THREE.Vector3();
      const offset = new THREE.Vector3();
      const pan = new THREE.Vector2();
      let landmarkHeight = 0;
      const points = new THREE.Vector3();
      let width = 1;
      let height = 1;
      const clamp = THREE.MathUtils.clamp;

      const changeZoom = magnitude => {
        orbit.radius = clamp(orbit.radius * magnitude, 11, selected === 'district' ? 840 : 140);
        dirty = true;
      };
      const selectView = view => {
        selected = view;
        orbit = {...presets[view]};
        pan.set(0, 0);
        landmarkHeight = 0;
        viewer.dataset.view = view;
        $('cityStops').hidden = view !== 'district';
        $('landmark').value = 'overview';
        setText('cameraHelp', view === 'district' ? 'Arrastra para recorrer el barrio · usa + y −' : 'Arrastra para girar · usa + y −');
        for (const button of views) button.setAttribute('aria-pressed', String(button.dataset.view === view));
        dirty = true;
      };
      function panDistrict(dx, dy) {
        const meters = orbit.radius / Math.max(1, height) * .75;
        pan.x = clamp(pan.x - (dx * Math.cos(orbit.angle) + dy * Math.sin(orbit.angle)) * meters, -CITY_EDGE, CITY_EDGE + 160);
        pan.y = clamp(pan.y + (dx * Math.sin(orbit.angle) - dy * Math.cos(orbit.angle)) * meters, -262, 262);
      }
      const landmarks = {
        river:{x:riverCenter(0), z:0, y:1.1, angle:-.63, tilt:1.05, radius:71},
        metro:{x:METRO_X, z:-17, y:5, angle:-.75, tilt:.68, radius:80},
        coltejer:{x:COLTEJER_X, z:COLTEJER_Z, y:11.6, angle:-.67, tilt:.48, radius:51}
      };
      $('landmark').onchange = () => {
        const place = landmarks[$('landmark').value];
        if (!place) { selectView('district'); return; }
        const {x, y, z, angle, tilt, radius} = place;
        pan.set(x, z);
        landmarkHeight = y;
        orbit = {angle, tilt, radius};
        dirty = true;
      };
      for (const button of views) button.onclick = () => selectView(button.dataset.view);
      $('zoomIn').onclick = () => changeZoom(.82);
      $('zoomOut').onclick = () => changeZoom(1.22);
      canvas.addEventListener('keydown', event => {
        const {key} = event;
        if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','+','-','='].includes(key)) return;
        event.preventDefault();
        if (selected === 'district') {
          if (key === 'ArrowLeft') panDistrict(46, 0);
          if (key === 'ArrowRight') panDistrict(-46, 0);
          if (key === 'ArrowUp') panDistrict(0, 46);
          if (key === 'ArrowDown') panDistrict(0, -46);
        } else {
          if (key === 'ArrowLeft') orbit.angle -= .13;
          if (key === 'ArrowRight') orbit.angle += .13;
          if (key === 'ArrowUp') orbit.tilt = Math.min(1.56, orbit.tilt + .11);
          if (key === 'ArrowDown') orbit.tilt = Math.max(.17, orbit.tilt - .11);
        }
        if (key === '+' || key === '=') changeZoom(.86);
        if (key === '-') changeZoom(1.16);
        dirty = true;
      });
      canvas.addEventListener('pointerdown', event => {
        if (drag || event.button !== 0) return;
        drag = {id:event.pointerId, x:event.clientX, y:event.clientY};
        canvas.setPointerCapture(event.pointerId);
      });
      canvas.addEventListener('pointermove', event => {
        if (drag?.id !== event.pointerId) return;
        const dx = event.clientX - drag.x;
        const dy = event.clientY - drag.y;
        if (selected === 'district') panDistrict(dx, dy);
        else {
          orbit.angle -= dx * .007;
          orbit.tilt = clamp(orbit.tilt + dy * .007, .17, 1.56);
        }
        drag.x = event.clientX;
        drag.y = event.clientY;
        dirty = true;
      });
      canvas.addEventListener('lostpointercapture', event => {
        if (drag?.id === event.pointerId) drag = null;
      });
      canvas.addEventListener('wheel', event => {
        if (document.activeElement !== canvas) return;
        event.preventDefault();
        changeZoom(Math.exp(clamp(event.deltaY * .0015, -.22, .22)));
      }, {passive:false});
      new ResizeObserver(([entry]) => {
        ({width, height} = entry.contentRect);
        if (!width || !height) return;
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
        renderer.setSize(width, height, false);
        dirty = true;
      }).observe(viewer);
      ({width, height} = viewer.getBoundingClientRect());
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);

      function tag(id, x, y, z) {
        const node = $(id);
        points.set(x, y, z).project(camera);
        node.hidden = points.z > 1 || Math.abs(points.x) > .83 || Math.abs(points.y) > .89;
        node.style.left = `${(points.x + 1) * width / 2}px`;
        node.style.top = `${(1 - points.y) * height / 2}px`;
      }

      function updateCamera(state, dt) {
        const narrow = camera.aspect < 1.13;
        const center = CROSSING_BY_ID[state.crossing].x;
        if (selected === 'follow') aim.set(Math.min(178, currentUnit(state).position + 4), .6, 1.6);
        else if (selected === 'top') aim.set(center - 5, 0, 0);
        else if (selected === 'district') aim.set(pan.x, landmarkHeight, pan.y);
        else aim.set(center + (center === 0 ? 3.0 : -5.0), center === 0 ? 9.4 : .58, -4.6);
        const localRadius = selected === 'crossing' && center !== 0 ? orbit.radius * .72 : orbit.radius;
        const radius = localRadius * (selected === 'district' ? Math.max(1, 1.04 / camera.aspect) : (narrow && selected !== 'follow' ? 1.10 : 1));
        offset.set(radius * Math.cos(orbit.tilt) * Math.sin(orbit.angle), radius * Math.sin(orbit.tilt), radius * Math.cos(orbit.tilt) * Math.cos(orbit.angle));
        desired.copy(aim).add(offset);
        const blend = snap || reduceMotion ? 1 : 1 - Math.exp(-dt * 12);
        target.lerp(aim, blend);
        camera.position.lerp(desired, blend);
        camera.lookAt(target);
        const altitude = camera.position.distanceTo(target);
        scene.fog.near = Math.max(125, altitude + 68);
        scene.fog.far = Math.max(610, altitude + 500);
        snap = false;
        return camera.position.distanceToSquared(desired) > 0.0002 || target.distanceToSquared(aim) > 0.0002;
      }

      function render(state, dt, playing) {
        if (!dirty && !playing) return;
        flowTime.value = state.time * 1.48;
        for (const {train, direction} of trains) {
          const start = direction > 0 ? -22 : -86;
          train.position.z = direction * ((state.time * 11 + start + 172) % 344 - 172);
        }
        const living = new Set();
        for (const car of state.vehicles) {
          living.add(car.id);
          if (!vehicles.has(car.id)) vehicles.set(car.id, makeVehicle(car));
          const {body, tail, beacons, wheels} = vehicles.get(car.id);
          const lane = LANES[car.lane];
          const {direction} = lane;
          const position = car.position * direction;
          if (lane.axis === 0) {
            body.position.set(position, 0, LANE_OFFSET * direction);
            body.rotation.y = direction > 0 ? 0 : Math.PI;
          } else {
            const [x, z] = townPoint(lane.crossings[0].x - LANE_OFFSET * direction, position);
            body.position.set(x, 0, z);
            body.rotation.y = direction > 0 ? -Math.PI / 2 : Math.PI / 2;
          }
          tail.emissiveIntensity = car.braking ? 1.25 : .12;
          for (const {rim, side, radius} of wheels) rim.rotation.z = -side * car.position / radius;
          if (beacons.length && !reduceMotion) {
            const pulse = Math.floor(state.time * 3.2) % 2;
            beacons.forEach((beacon, index) => {beacon.emissiveIntensity = pulse === index ? 2.6 : .035;});
          }
        }
        for (const [id, vehicle] of vehicles) {
          if (living.has(id)) continue;
          scene.remove(vehicle.body);
          vehicle.tail.dispose();
          for (const light of vehicle.beacons) light.dispose();
          vehicle.body.traverse(part => {
            if (part.geometry?.type === 'PlaneGeometry') part.geometry.dispose();
          });
          vehicles.delete(id);
        }
        for (const [id, controller] of Object.entries(state.controllers)) {
          const [a, b] = lamps(controller);
          signals[id][0].forEach(head => showSignal(head, a));
          signals[id][1].forEach(head => showSignal(head, b));
          signals[id][0][0].indicator.emissiveIntensity = cameraEnabled(controller) ? 3 : 0;
        }
        dirty = updateCamera(state, dt);
        renderer.render(scene, camera);
        const districtView = selected === 'district';
        const center = CROSSING_BY_ID[state.crossing].x;
        if (districtView) tag('mapTag', center, 4, 0);
        else {
          $('mapTag').hidden = true;
          tag('tagA', center + RADIO_X, 5.88, RADIO_Z);
          tag('tagB', center - 5.7, 5.88, -8.8);
        }
        if (districtView) $('tagA').hidden = $('tagB').hidden = true;
        for (const [name, unit] of Object.entries(state.responders)) {
          if (!districtView && unit.position <= LANES[unit.lane].end) tag(`tag-${name}`, unit.position, name === 'ambulance' ? 3.1 : 2.39, LANE_OFFSET);
          else $(`tag-${name}`).hidden = true;
        }
      }

      return {render, refresh() { dirty = true; }, reset() { selectView('crossing'); snap = true; }};
    }
  })();
