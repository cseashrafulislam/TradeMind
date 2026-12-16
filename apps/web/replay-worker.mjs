import {replayBatch} from "../../packages/strategy/src/replay.mjs";
import {replayPortfolio} from "../../packages/strategy/src/portfolio.mjs";
self.onmessage=({data})=>{try{self.postMessage({items:(data.mode==="portfolio"?[replayPortfolio(data.inputs,data.options)]:replayBatch(data.inputs,data.options)).map(({trades,openPosition,...r})=>({...r,openPosition:!!openPosition}))});}catch(e){self.postMessage({error:e.message});}};
