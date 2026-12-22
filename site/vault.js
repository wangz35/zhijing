// The public site ships only encrypted workspace content. The key stays local.
const vault = (() => {
  const store = "zhijing.local.v1", utf = new TextEncoder();
  const encode = buffer => {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 32768)
      binary += String.fromCharCode(...bytes.subarray(i, i+32768));
    return btoa(binary);
  };
  const decode = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const random = n => crypto.getRandomValues(new Uint8Array(n));
  let secret, salt, original, initial, written, queue = Promise.resolve(), dirty = false, generation = 0;

  const derive = (material, salt) => crypto.subtle.deriveKey(
    {name:"PBKDF2",hash:"SHA-256",salt,iterations:600000},material,
    {name:"AES-GCM",length:256},false,["encrypt","decrypt"]
  );
  async function open(password, packet) {
    const material = await crypto.subtle.importKey("raw",utf.encode(password),"PBKDF2",false,["deriveKey"]);
    const workspaceKey = await derive(material, decode(packet.salt));
    let workspace;
    try {
      const payload = await crypto.subtle.decrypt(
        {name:"AES-GCM", iv:decode(packet.iv)},workspaceKey,decode(packet.box)
      );
      workspace = JSON.parse(new TextDecoder().decode(payload));
    } catch {
      throw Error("密钥不匹配或课程包损坏，请检查密钥后重试。");
    }
    original = localStorage.getItem(store);
    const value = JSON.parse(original);
    salt = value?.vault === 1 ? decode(value.salt) : random(16);
    secret = await derive(material,salt);
    if (value?.vault === 1) {
      const clear = await crypto.subtle.decrypt({name:"AES-GCM",iv:decode(value.iv)},secret,decode(value.box));
      written = new TextDecoder().decode(clear);
      initial = JSON.parse(written);
    } else initial = value;
    return workspace;
  }

  function persist(data) {
    const snapshot = JSON.stringify(data);
    const version = ++generation;
    dirty = true;
    queue = queue.catch(()=>{}).then(async () => {
      if (version !== generation) return;
      const iv = random(12);
      const encrypted = snapshot === written ? null :
        await crypto.subtle.encrypt({name:"AES-GCM",iv},secret,utf.encode(snapshot));
      if (version !== generation) return;
      if (localStorage.getItem(store) !== original)
        throw Error("另一标签页更改了数据，请先导出并刷新。");
      if (encrypted) {
        const next = JSON.stringify({vault:1,salt:encode(salt),iv:encode(iv),box:encode(encrypted)});
        localStorage.setItem(store,next);
        original = next;
        written = snapshot;
      }
      dirty = false;
    });
    return queue;
  }
  window.addEventListener("beforeunload", e => {
    if (dirty) { e.preventDefault(); e.returnValue = true; }
  });
  window.addEventListener("pageshow", e => {if (e.persisted && secret) location.reload()});
  return {open, persist, get initial(){return initial}, get pending(){return queue}};
})();

document.querySelector("#unlock").onsubmit = async e => {
  e.preventDefault();
  const field = document.querySelector("#passkey"), error = document.querySelector("#keyError");
  const submit = e.target.querySelector("button");
  submit.disabled = true;
  error.textContent = "正在解锁…";
  try {
    if (!crypto.subtle) throw Error("请通过 HTTPS 打开知径。");
    let packet;
    try {
      const response = await fetch("./workspace.json",{cache:"no-store",credentials:"omit"});
      if (!response.ok) throw Error();
      packet = await response.json();
      if (packet?.version !== 1 || !packet.box || !packet.iv || !packet.salt) throw Error();
    } catch {
      throw Error("请检查网络后重试，未能加载加密课程包。");
    }
    const files = await vault.open(field.value.trim(),packet);
    field.value = "";
    document.body.insertAdjacentHTML("beforeend", files["shell.html"]);
    const source = ["seed.js","execution.js","lessons.js","course.js","app.js"]
      .map(name => files[name]).join("\n;\n");
    const url = URL.createObjectURL(new Blob([source], {type:"text/javascript"}));
    const script = document.createElement("script");
    script.src = url;
    script.onload = script.onerror = () => {
      URL.revokeObjectURL(url);
      script.remove();
      if (document.body.classList.contains("locked"))
        error.textContent="学习空间未能启动，请检查浏览器策略或刷新重试。";
    };
    document.head.append(script);
  } catch (err) {
    error.textContent = err.message.startsWith("密钥") || err.message.startsWith("请通过")
      ? err.message : "无法读取本地记录，请检查浏览器存储权限。原数据未修改。";
    field.select();
    submit.disabled = false;
  }
};
