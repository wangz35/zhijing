let lang,
  py,
  count = 0;
const emit = self.postMessage.bind(self);
function send(text, error = false) {
  text = String(text);
  if (count >= 65537) return;
  text = text.slice(0, 65537 - count);
  count += text.length;
  emit({ kind: "out", text, error });
}
function format(v) {
  if (v !== null && typeof v === "object") {
    try {
      return JSON.stringify(v, null, 2);
    } catch {}
  }
  return String(v);
}
function restrict() {
  for (const key of [
    "fetch",
    "XMLHttpRequest",
    "WebSocket",
    "EventSource",
    "importScripts",
    "Worker",
    "SharedWorker",
    "BroadcastChannel",
    "indexedDB",
    "caches",
    "navigator",
    "WebTransport",
    "RTCPeerConnection",
    "postMessage",
  ]) {
    try {
      Object.defineProperty(self, key, {
        value: undefined,
        writable: false,
        configurable: false,
      });
    } catch {}
  }
}
self.onmessage = async ({ data }) => {
  try {
    if (!lang) {
      lang = data.lang;
      if (lang === "python") {
        importScripts("vendor/py/pyodide.js");
        py = await loadPyodide({
          indexURL: new URL("./vendor/py/", location.href).href,
          stdin: () => null,
        });
        const packages = (data.packages||[]).filter(name=>["numpy","pyyaml","packaging"].includes(name));
        if (packages.length) await py.loadPackage(packages, {checkIntegrity:true});
        py.FS.mkdirTree("/practice");
        py.FS.chdir("/practice");
        py.runPython("import sys; sys.path.insert(0, '/practice')");
        py.setStdout({
          write: (b) => {
            send(new TextDecoder().decode(b));
            return b.length;
          },
        });
        py.setStderr({
          write: (b) => {
            send(new TextDecoder().decode(b), true);
            return b.length;
          },
        });
      } else if (lang === "typescript")
        importScripts("vendor/ts/typescript.js");
      restrict();
      emit({ kind: "ready" });
      return;
    }
    self.onmessage = null;
    let code = data.code,
      exitCode = 0;
    if (lang === "python") {
      for(const file of data.files||[]){
        if(/^[\w-][\w.-]*\.(py|json)$/.test(file.title))
          py.FS.writeFile(file.title,file.code,{encoding:"utf8"});
      }
      const entry=/^[\w-][\w.-]*\.py$/.test(data.filename) ? data.filename : "practice.py";
      py.globals.set("_filename", "/practice/"+entry);
      py.globals.set("_source", code);
      exitCode = py.runPython(
        "import sys, traceback\n_exit = 0\ntry:\n    exec(compile(_source, _filename, 'exec'), {'__name__':'__main__','__file__':_filename})\nexcept SystemExit as e:\n    _exit = 0 if e.code is None else e.code if isinstance(e.code,int) else 1\n    if e.code is not None and not isinstance(e.code,int): print(e.code,file=sys.stderr)\nexcept BaseException:\n    traceback.print_exc()\n    _exit = 1\nfinally:\n    sys.stdout.flush()\n    sys.stderr.flush()\n_exit",
      );
    } else {
      if (lang === "typescript") {
        const res = ts.transpileModule(code, {
          compilerOptions: {
            target: ts.ScriptTarget.ES2020,
            module: ts.ModuleKind.ESNext,
          },
          reportDiagnostics: true,
        });
        const errors = res.diagnostics.filter(
          (d) => d.category === ts.DiagnosticCategory.Error,
        );
        if (errors.length)
          throw new SyntaxError(
            errors
              .map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"))
              .join("\n"),
          );
        code = res.outputText;
      }
      for (const k of ["log", "info", "debug", "warn", "error", "dir", "table"])
        console[k] = (...args) =>
          send(
            args.map(format).join(" ") + "\n",
            k === "error" || k === "warn",
          );
      const AsyncFunction = Object.getPrototypeOf(
        async function () {},
      ).constructor;
      await new AsyncFunction('"use strict";\n' + code)();
    }
    emit({ kind: "end", reason: "done", exitCode });
  } catch (e) {
    emit({
      kind: "end",
      exitCode: 1,
      reason: "error",
      message: String(e.stack || e).slice(0, 12000),
    });
  }
};
