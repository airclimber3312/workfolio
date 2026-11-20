import {createContext,useContext,type ReactNode} from 'react';
import type {DesktopState} from '../../hooks/useDesktop';
import {modelKey,type ModelCategory} from '../../../../shared/modelLibrary';
const Context=createContext<{state:DesktopState;open:()=>void}|null>(null);
export function ModelAvailabilityProvider({state,open,children}:{state:DesktopState;open:()=>void;children:ReactNode}) {return <Context.Provider value={{state,open}}>{children}</Context.Provider>;}
export function useModelAvailability(){
 const context=useContext(Context);
 const available=(category:ModelCategory,name:string)=>!!context?.state.modelLibrary.find(model=>model.id===modelKey(category,name))?.installed;
 return {available,providerStatus:context?.state.providerStatus,ready:!!context?.state.modelsReady,openModels:()=>context?.open()};
}
export function ModelLibraryHint(){const {ready,openModels}=useModelAvailability();return <small className="model-library-hint">{ready?'Unavailable models are disabled.':'Checking downloaded models...'} <button type="button" onClick={openModels}>Manage in Models</button></small>;}
