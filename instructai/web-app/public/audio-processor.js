class AudioProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._chunks = [];
    this._totalSamples = 0;
    this._batchSamples = Math.max(1, Math.round(sampleRate * 0.04));
  }

  process(inputs) {
    const input = inputs[0];
    if (input && input.length > 0) {
      const channelData = input[0];
      if (channelData && channelData.length > 0) {
        this._chunks.push(channelData.slice());
        this._totalSamples += channelData.length;

        while (this._totalSamples >= this._batchSamples) {
          const out = new Float32Array(this._batchSamples);
          let offset = 0;
          while (offset < this._batchSamples) {
            const head = this._chunks[0];
            const need = this._batchSamples - offset;
            const take = Math.min(need, head.length);
            out.set(head.subarray(0, take), offset);
            offset += take;
            if (take === head.length) {
              this._chunks.shift();
            } else {
              this._chunks[0] = head.subarray(take);
            }
          }
          this._totalSamples -= this._batchSamples;
          this.port.postMessage(out);
        }
      }
    }
    return true;
  }
}

registerProcessor('audio-processor', AudioProcessor);