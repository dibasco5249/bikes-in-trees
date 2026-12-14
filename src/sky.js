import * as THREE from 'three';

export function makeSky() {
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { uTop: { value: new THREE.Color() }, uHor: { value: new THREE.Color() }, uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uSunCol: { value: new THREE.Color() }, uCloud: { value: 0 }, uTime: { value: 0 }, uNight: { value: 0 } },
    vertexShader: `varying vec3 vD; void main(){ vD = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position = p.xyww; }`,
    fragmentShader: `uniform vec3 uTop,uHor,uSunDir,uSunCol; uniform float uCloud,uTime,uNight; varying vec3 vD;
      float h(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y);}
      float n(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+1.),f.x),f.y);}
      float fbm(vec2 p){ float s=0.,a=.5; for(int i=0;i<4;i++){ s+=a*n(p); p*=2.03; a*=.5;} return s; }
      void main(){ vec3 d=normalize(vD); float y=max(d.y,0.0);
        vec3 col = mix(uHor, uTop, pow(y, 0.55));
        float sd = max(dot(d, normalize(uSunDir)), 0.0);
        col += uSunCol * (pow(sd, 900.0) * 3.0 + pow(sd, 12.0) * 0.25) * (1.0 - uCloud * 0.85);
        if (d.y > 0.0) { vec2 uv = d.xz / (d.y + 0.15) * 1.6 + vec2(uTime*0.004, 0.0);
          float c = smoothstep(0.55 - uCloud*0.35, 0.85 - uCloud*0.2, fbm(uv));
          vec3 cc = mix(vec3(1.0,0.97,0.93), uHor, 0.35) * (0.55 + 0.45*(1.0-uNight)); cc = mix(cc, uHor*0.9, uCloud*0.5);
          col = mix(col, cc, c * smoothstep(0.0, 0.12, d.y) * (0.6 + 0.4*uCloud));
          float st = step(0.9975, h(floor(d.xz/(d.y+0.3)*300.0))) * uNight * (1.0-uCloud); col += st; }
        else col = uHor * 0.92;
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(4000, 32, 16), m);
  mesh.frustumCulled = false; mesh.renderOrder = -1;
  return mesh;
}

// Particles that live in a box around the camera and wrap, so they cost nothing to "move".
function particleMat(kind) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uAmt: { value: 0 }, uPx: { value: 1 }, uCol: { value: new THREE.Color(kind === 'rain' ? '#c8d2dc' : '#ffffff') } },
    vertexShader: `uniform float uTime, uAmt, uPx; uniform vec3 uCam; attribute float aSeed; attribute float aEnd; attribute vec3 aCol; varying vec3 vCol; varying float vA; varying float vSeed;
      void main(){ vec3 p = position; float s = aSeed;
        ${kind === 'snow' ? 'p.y -= uTime * (1.1 + s * 0.8); p.x += sin(uTime*0.9 + s*40.0)*0.8; p.z += cos(uTime*0.7 + s*30.0)*0.8;' : ''}
        ${kind === 'rain' ? 'p.y -= uTime * 16.0 * (0.85 + s*0.3); p.x -= uTime*1.5;' : ''}
        ${kind === 'leaf' ? 'p.y -= uTime * (0.7 + s*0.6); p.x += sin(uTime*1.3 + s*50.0)*1.6 + uTime*0.6; p.z += cos(uTime*1.1 + s*20.0)*1.2;' : ''}
        vec3 box = vec3(70.0, 36.0, 70.0);
        vec3 q = mod(p - uCam + box*0.5, box) - box*0.5 + uCam;
        ${kind === 'rain' ? 'q += vec3(0.08, 0.7, 0.0) * aEnd;' : ''}
        vec4 mv = modelViewMatrix * vec4(q, 1.0); gl_Position = projectionMatrix * mv;
        vA = step(s, uAmt) * smoothstep(60.0, 20.0, -mv.z); vCol = aCol; vSeed = s;
        gl_PointSize = ${kind === 'snow' ? '6.0' : '9.0'} * uPx * 20.0 / max(-mv.z, 1.0); }`,
    fragmentShader: `uniform vec3 uCol; varying vec3 vCol; varying float vA; varying float vSeed;
      void main(){ ${kind === 'rain' ? 'gl_FragColor = vec4(uCol, 0.35*vA);' : kind === 'snow'
        ? 'vec2 c = gl_PointCoord-0.5; float a = smoothstep(0.5, 0.15, length(c)); gl_FragColor = vec4(uCol, a*vA*0.95);'
        : 'vec2 c = gl_PointCoord-0.5; float ang = vSeed*6.28; c = mat2(cos(ang),-sin(ang),sin(ang),cos(ang))*c; float a = smoothstep(0.5,0.4, length(c*vec2(1.0,2.2))); gl_FragColor = vec4(vCol, a*vA);'}
        if (gl_FragColor.a < 0.02) discard; }`,
  });
}

export function makeWeatherFX(scene) {
  const make = (kind, n) => {
    const g = new THREE.BufferGeometry(), per = kind === 'rain' ? 2 : 1;
    const pos = new Float32Array(n * per * 3), seed = new Float32Array(n * per), end = new Float32Array(n * per), col = new Float32Array(n * per * 3);
    const leafCols = ['#d2462a', '#e3832b', '#e5b53a', '#9a5a2a'].map(c => new THREE.Color(c));
    for (let i = 0; i < n; i++) {
      const x = (Math.random() - 0.5) * 70, y = Math.random() * 36, z = (Math.random() - 0.5) * 70, s = Math.random(), cc = leafCols[(Math.random() * 4) | 0];
      for (let k = 0; k < per; k++) { const j = i * per + k; pos.set([x, y, z], j * 3); seed[j] = s; end[j] = k; col.set([cc.r, cc.g, cc.b], j * 3); }
    }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    g.setAttribute('aEnd', new THREE.BufferAttribute(end, 1)); g.setAttribute('aCol', new THREE.BufferAttribute(col, 3));
    const obj = kind === 'rain' ? new THREE.LineSegments(g, particleMat(kind)) : new THREE.Points(g, particleMat(kind));
    obj.frustumCulled = false; scene.add(obj); return obj;
  };
  const fx = { snow: make('snow', 9000), rain: make('rain', 7000), leaf: make('leaf', 500) };
  return {
    fx,
    update(t, cam, weather, px) {
      const amts = { snow: weather === 'snow' ? 1 : 0, rain: weather === 'rain' ? 1 : 0, leaf: weather === 'clear' ? 0.6 : weather === 'overcast' ? 1 : weather === 'rain' ? 0.3 : 0 };
      for (const [k, o] of Object.entries(fx)) { const u = o.material.uniforms; u.uTime.value = t; u.uCam.value.copy(cam); u.uAmt.value = amts[k]; u.uPx.value = px; o.visible = amts[k] > 0; }
    },
  };
}
