import {replayBatch} from "../../packages/strategy/src/replay.mjs";
self.onmessage=({data})=>{try{self.postMessage({items:replayBatch(data.inputs,data.options).map(({trades,openPosition,...r})=>({...r,openPosition:!!openPosition}))});}catch(e){self.postMessage({error:e.message});}};
