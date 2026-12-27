// This function is serialized into both renderer builds. It uses only same-origin, owner-protected HTTP.
export function loadLocalVoxMedia(instance, signal) {
  if (!dailyVoiceSocket(window,location)) return;
  const endpoint=new URL('/dsh-purple-live/v1/dsh/local-media',location.href);
  return fetch(endpoint,{credentials:'same-origin',redirect:'error',cache:'no-store',signal})
    .then(async response=>{
      if (!response.ok) return;
      const {media}=await response.json();
      if (signal.aborted || !instance.shell.isConnected || !media) return;
      const image=x=>typeof x==='string'&&x.length<=70000&&/^data:image\/webp;base64,[A-Za-z0-9+/]+=*$/.test(x);
      const cue=x=>typeof x==='string'&&x.length<=144000&&/^[A-Za-z0-9+/]+=*$/.test(x);
      if(!image(media.portrait)||!image(media.mark)||!Array.isArray(media.cues)||
        ![0,3].includes(media.cues.length)||!media.cues.every(cue)) return;
      dailyPortraitOptions.portraitSrc=media.portrait;dailyPortraitOptions.kittenSrc=media.mark;
      bundledWakeClips.splice(0,bundledWakeClips.length,...media.cues);
      completionClipIndex=['wake-1','wake-2','wake-3'].indexOf(media.completionCue);
      instance.refreshAvatar();
    }).catch(()=>{});
}


export function loadLocalVoxMediaWindows(instance, signal) {
  if (!dailyVoiceSocket(window,location)) return;
  const endpoint=new URL('/dsh-purple-live/v1/dsh/local-media',location.href);
  return fetch(endpoint,{credentials:'same-origin',redirect:'error',cache:'no-store',signal})
    .then(async response=>{
      if (!response.ok) return;
      const {media}=await response.json();
      if (signal.aborted || !instance.shell.isConnected || !media) return;
      const image=x=>typeof x==='string'&&x.length<=70000&&/^data:image\/webp;base64,[A-Za-z0-9+/]+=*$/.test(x);
      const cue=x=>typeof x==='string'&&x.length<=144000&&/^[A-Za-z0-9+/]+=*$/.test(x);
      const petArt=media.fishAppearance;
      const fishPreview=petArt?.status==='ready'&&typeof petArt.preview==='string'&&petArt.preview.length===667522&&/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(petArt.preview)?petArt.preview:null;
      instance.nativeAppearance?.({classic:image(media.portrait)?media.portrait:null,
        fish:fishPreview,fishStatus:fishPreview?'ready':petArt?.status==='invalid'||petArt?.status==='ready'?'invalid':'unavailable'});
      if(!image(media.portrait)||!image(media.mark)||!Array.isArray(media.cues)||
        ![0,3].includes(media.cues.length)||!media.cues.every(cue)) return;
      dailyPortraitOptions.portraitSrc=media.portrait;dailyPortraitOptions.kittenSrc=media.mark;
      bundledWakeClips.splice(0,bundledWakeClips.length,...media.cues);
      completionClipIndex=['wake-1','wake-2','wake-3'].indexOf(media.completionCue);
      instance.refreshAvatar();
    }).catch(()=>{});
}

export function addLocalMediaAdapter(fragment,windows=false) {
  const replace=(before,after)=>{
    if(!fragment.includes(before))throw Error('local media renderer hook changed');
    fragment=fragment.replace(before,after);
  };
  const signature=fragment.includes('function mountVoxDesktop(bridge,onPending,pendingChannel,nativeUI){')?'function mountVoxDesktop(bridge,onPending,pendingChannel,nativeUI){':'function mountVoxDesktop(bridge,onPending,pendingChannel){';
  replace(signature, 'let completionClipIndex=-1;\n'+(windows?loadLocalVoxMediaWindows:loadLocalVoxMedia).toString()+'\n'+signature+'\n  const mediaLifetime=new AbortController();');
  replace('window.__voxPurpleInstance=instance;', 'window.__voxPurpleInstance=instance;\n    '+(windows?'loadLocalVoxMediaWindows':'loadLocalVoxMedia')+'(instance,mediaLifetime.signal);');
  replace('instance.dispose();theme.remove();','mediaLifetime.abort();instance.dispose();theme.remove();');
  return fragment;
}
