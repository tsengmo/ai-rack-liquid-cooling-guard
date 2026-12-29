/* 液冷哨兵 LiquidGuard — 極簡 MQTT 3.1.1 over WebSocket 客戶端
 * 只實作監控所需：CONNECT / SUBSCRIBE / PUBLISH(QoS0) / PING / 接收訊息。
 * 不依賴任何外部函式庫（無 CDN），APP/EXE 離線打包也能用。
 */
(function (root) {
  'use strict';

  function encStr(s) {
    var bytes = new TextEncoder().encode(s);
    var out = new Uint8Array(2 + bytes.length);
    out[0] = bytes.length >> 8; out[1] = bytes.length & 0xff;
    out.set(bytes, 2);
    return out;
  }
  function encLen(len) {
    var out = [];
    do {
      var b = len % 128; len = Math.floor(len / 128);
      if (len > 0) b |= 0x80;
      out.push(b);
    } while (len > 0);
    return out;
  }
  function packet(type, payload) {
    var head = [type].concat(encLen(payload.length));
    var out = new Uint8Array(head.length + payload.length);
    out.set(head, 0); out.set(payload, head.length);
    return out;
  }
  function concat(arrays) {
    var total = arrays.reduce(function (n, a) { return n + a.length; }, 0);
    var out = new Uint8Array(total), off = 0;
    arrays.forEach(function (a) { out.set(a, off); off += a.length; });
    return out;
  }

  /**
   * opts: {url, clientId, username, password, keepAliveSec,
   *        onMessage(topic, payloadText), onStatus(status, detail)}
   * status: connecting|connected|disconnected|error
   */
  function Client(opts) {
    this.opts = opts;
    this.ws = null;
    this.buf = new Uint8Array(0);
    this.pingTimer = null;
    this.packetId = 1;
    this.closedByUser = false;
  }

  Client.prototype.connect = function () {
    var self = this;
    this.closedByUser = false;
    this.opts.onStatus('connecting', this.opts.url);
    var ws;
    try {
      ws = new WebSocket(this.opts.url, 'mqtt');
    } catch (e) {
      this.opts.onStatus('error', 'WebSocket 建立失敗：' + e.message);
      return;
    }
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.onopen = function () {
      var keepAlive = self.opts.keepAliveSec || 45;
      var flags = 0x02; // clean session
      var parts = [encStr('MQTT'), new Uint8Array([4, 0, keepAlive >> 8, keepAlive & 0xff])];
      var payload = [encStr(self.opts.clientId || ('liquidguard-' + Math.random().toString(16).slice(2, 10)))];
      if (self.opts.username) { flags |= 0x80; payload.push(encStr(self.opts.username)); }
      if (self.opts.password) { flags |= 0x40; payload.push(encStr(self.opts.password)); }
      parts[1][1] = flags;
      ws.send(packet(0x10, concat(parts.concat(payload))));
    };
    ws.onmessage = function (ev) { self._onData(new Uint8Array(ev.data)); };
    ws.onerror = function () { self.opts.onStatus('error', '連線錯誤（檢查 broker 位址/埠/協定 ws 或 wss）'); };
    ws.onclose = function (ev) {
      self._stopPing();
      if (!self.closedByUser) self.opts.onStatus('disconnected', '連線中斷（code ' + ev.code + '）');
    };
  };

  Client.prototype._startPing = function () {
    var self = this;
    this._stopPing();
    this.pingTimer = setInterval(function () {
      if (self.ws && self.ws.readyState === 1) self.ws.send(packet(0xc0, new Uint8Array(0)));
    }, ((this.opts.keepAliveSec || 45) * 1000) / 2);
  };
  Client.prototype._stopPing = function () {
    if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null; }
  };

  Client.prototype.subscribe = function (topic) {
    if (!this.ws || this.ws.readyState !== 1) return;
    var id = this.packetId++ & 0xffff;
    var payload = concat([new Uint8Array([id >> 8, id & 0xff]), encStr(topic), new Uint8Array([0])]);
    this.ws.send(packet(0x82, payload));
  };

  Client.prototype.publish = function (topic, text) {
    if (!this.ws || this.ws.readyState !== 1) return false;
    this.ws.send(packet(0x30, concat([encStr(topic), new TextEncoder().encode(text)])));
    return true;
  };

  Client.prototype.disconnect = function () {
    this.closedByUser = true;
    this._stopPing();
    if (this.ws) {
      try { if (this.ws.readyState === 1) this.ws.send(packet(0xe0, new Uint8Array(0))); } catch (e) { /* 忽略 */ }
      try { this.ws.close(); } catch (e) { /* 忽略 */ }
      this.ws = null;
    }
    this.opts.onStatus('disconnected', '已手動斷線');
  };

  Client.prototype._onData = function (chunk) {
    var merged = new Uint8Array(this.buf.length + chunk.length);
    merged.set(this.buf, 0); merged.set(chunk, this.buf.length);
    this.buf = merged;
    for (;;) {
      if (this.buf.length < 2) return;
      var mul = 1, len = 0, pos = 1, b;
      do {
        if (pos >= this.buf.length) return;
        b = this.buf[pos++];
        len += (b & 0x7f) * mul; mul *= 128;
      } while (b & 0x80);
      if (this.buf.length < pos + len) return;
      var type = this.buf[0] >> 4;
      var flags = this.buf[0] & 0x0f;
      var body = this.buf.slice(pos, pos + len);
      this.buf = this.buf.slice(pos + len);
      this._onPacket(type, flags, body);
    }
  };

  Client.prototype._onPacket = function (type, flags, body) {
    if (type === 2) { // CONNACK
      var rc = body[1];
      if (rc === 0) {
        this.opts.onStatus('connected', '已連線');
        this._startPing();
        if (this.opts.onConnect) this.opts.onConnect();
      } else {
        var msgs = { 1: '協定版本不接受', 2: 'Client ID 被拒', 3: '伺服器無法使用', 4: '帳號或密碼錯誤', 5: '未授權' };
        this.opts.onStatus('error', 'Broker 拒絕連線：' + (msgs[rc] || ('code ' + rc)));
      }
    } else if (type === 3) { // PUBLISH
      var tlen = (body[0] << 8) | body[1];
      var topic = new TextDecoder().decode(body.slice(2, 2 + tlen));
      var off = 2 + tlen;
      var qos = (flags >> 1) & 0x03;
      if (qos > 0) off += 2; // packet id（QoS1 需 PUBACK，此處回覆以免 broker 重送）
      if (qos === 1 && this.ws && this.ws.readyState === 1) {
        this.ws.send(packet(0x40, body.slice(2 + tlen, 4 + tlen)));
      }
      var text = new TextDecoder().decode(body.slice(off));
      this.opts.onMessage(topic, text);
    }
    // SUBACK(9) / PINGRESP(13) 不需處理
  };

  root.LGMqtt = { Client: Client };
})(typeof window !== 'undefined' ? window : globalThis);
