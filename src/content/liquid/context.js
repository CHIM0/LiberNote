import React, {createContext, useContext, useSyncExternalStore} from 'react';

export const SafariLiquidServiceContext = createContext(null);

export function SafariLiquidProvider({service, children}) {
    return React.createElement(
        SafariLiquidServiceContext.Provider,
        {value:service ?? null},
        children,
    );
}

export function useSafariLiquidService() {
    return useContext(SafariLiquidServiceContext);
}

const emptySubscribe = () => () => {};
const unavailableSnapshot = () => 'unavailable';
const zeroGeometryVersion = () => 0;

export function useSafariLiquidStatus(service) {
    return useSyncExternalStore(
        service?.subscribe ?? emptySubscribe,
        service?.getStatus ?? unavailableSnapshot,
        service?.getStatus ?? unavailableSnapshot,
    );
}

export function useSafariLiquidGeometry(service) {
    return useSyncExternalStore(
        service?.subscribeToGeometry ?? emptySubscribe,
        service?.getGeometryVersion ?? zeroGeometryVersion,
        service?.getGeometryVersion ?? zeroGeometryVersion,
    );
}
